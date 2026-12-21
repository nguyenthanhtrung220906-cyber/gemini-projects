import {
  db,
  type GeminiProjectsDB,
  type ProjectChatRecord,
  type ProjectRecord,
  type SourceCategory,
  type SourceKind,
  type SourceRecord,
} from '../db/database';
import { getCheckpointPrompt, getMaxAttachments } from '../db/repository';
import { normalizeGeminiChatUrl } from '../shared/geminiUrl';

export const BACKUP_APP_ID = 'gemini-projects-extension';
export const BACKUP_SCHEMA_VERSION = 1;

export type BackupScope = 'all' | 'project';
export type ImportMode = 'merge' | 'overwrite';

export interface SerializedBackupSource {
  id: string;
  projectId: string;
  name: string;
  category: SourceCategory;
  kind: SourceKind;
  mimeType: string;
  size: number;
  enabled: boolean;
  extractedText: string;
  blobBase64?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackupSettingsPayload {
  maxAttachments?: number;
  checkpointPrompt?: string;
}

export interface BackupPayloadV1 {
  app: typeof BACKUP_APP_ID;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  scope: BackupScope;
  exportedAt: string;
  projects: ProjectRecord[];
  sources: SerializedBackupSource[];
  chats: ProjectChatRecord[];
  settings?: BackupSettingsPayload;
}

export interface ExportBackupResult {
  payload: BackupPayloadV1;
  jsonString: string;
  filename: string;
  sizeBytes: number;
  binaryCount: number;
}

export interface BackupValidationSummary {
  scope: BackupScope;
  exportedAt: string;
  projectCount: number;
  sourceCount: number;
  binaryCount: number;
  chatCount: number;
  sizeBytes: number;
}

export type BackupValidationResult =
  | { ok: true; payload: BackupPayloadV1; summary: BackupValidationSummary }
  | { ok: false; error: string };

export interface ImportResult {
  projectsImported: number;
  sourcesImported: number;
  chatsImported: number;
  renamedProjects: string[];
}

const VALID_CATEGORIES = new Set<SourceCategory>(['core_doc', 'checkpoint']);
const VALID_KINDS = new Set<SourceKind>(['text', 'docx', 'binary']);

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsArrayBuffer(blob);
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await readBlobAsArrayBuffer(blob);
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function formatDateStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function sanitizeFilenameSegment(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'project';
}

async function serializeSources(sources: SourceRecord[]): Promise<{
  serialized: SerializedBackupSource[];
  binaryCount: number;
}> {
  const serialized: SerializedBackupSource[] = [];
  let binaryCount = 0;

  for (const src of sources) {
    let blobBase64: string | undefined;
    if (src.blob && (src.kind === 'binary' || src.kind === 'docx')) {
      blobBase64 = await blobToBase64(src.blob);
      if (src.kind === 'binary') {
        binaryCount += 1;
      }
    }

    serialized.push({
      id: src.id,
      projectId: src.projectId,
      name: src.name,
      category: src.category,
      kind: src.kind,
      mimeType: src.mimeType,
      size: src.size,
      enabled: src.enabled,
      extractedText: src.extractedText,
      blobBase64,
      createdAt: src.createdAt,
      updatedAt: src.updatedAt,
    });
  }

  return { serialized, binaryCount };
}

export async function exportAllDataToBackup(
  database: GeminiProjectsDB = db,
): Promise<ExportBackupResult> {
  const [projects, rawSources, chats, maxAttachments, checkpointPrompt] = await Promise.all([
    database.projects.toArray(),
    database.sources.toArray(),
    database.chats.toArray(),
    getMaxAttachments(database),
    getCheckpointPrompt(database),
  ]);

  const { serialized, binaryCount } = await serializeSources(rawSources);
  const normalizedChats = chats.map((c) => ({
    ...c,
    url: normalizeGeminiChatUrl(c.url) ?? c.url,
  }));

  const payload: BackupPayloadV1 = {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    scope: 'all',
    exportedAt: new Date().toISOString(),
    projects,
    sources: serialized,
    chats: normalizedChats,
    settings: {
      maxAttachments,
      checkpointPrompt,
    },
  };

  const jsonString = JSON.stringify(payload, null, 2);
  const sizeBytes = new Blob([jsonString]).size;

  return {
    payload,
    jsonString,
    filename: `gemini-projects-backup-all-${formatDateStamp()}.json`,
    sizeBytes,
    binaryCount,
  };
}

export async function exportProjectToBackup(
  projectId: string,
  database: GeminiProjectsDB = db,
): Promise<ExportBackupResult> {
  const project = await database.projects.get(projectId);
  if (!project) {
    throw new Error('Không tìm thấy Project cần xuất dữ liệu.');
  }

  const [rawSources, chats] = await Promise.all([
    database.sources.where('projectId').equals(projectId).toArray(),
    database.chats.where('projectId').equals(projectId).toArray(),
  ]);

  const { serialized, binaryCount } = await serializeSources(rawSources);
  const normalizedChats = chats.map((c) => ({
    ...c,
    url: normalizeGeminiChatUrl(c.url) ?? c.url,
  }));

  const payload: BackupPayloadV1 = {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    scope: 'project',
    exportedAt: new Date().toISOString(),
    projects: [project],
    sources: serialized,
    chats: normalizedChats,
  };

  const jsonString = JSON.stringify(payload, null, 2);
  const sizeBytes = new Blob([jsonString]).size;

  return {
    payload,
    jsonString,
    filename: `gemini-project-${sanitizeFilenameSegment(project.name)}-${formatDateStamp()}.json`,
    sizeBytes,
    binaryCount,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateBackupJson(rawText: string): BackupValidationResult {
  const sizeBytes = new Blob([rawText]).size;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'File JSON không hợp lệ hoặc bị hỏng (không thể phân tích cú pháp).',
    };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'Cấu trúc file sao lưu không hợp lệ (cần là một đối tượng JSON).' };
  }

  if (parsed.app !== BACKUP_APP_ID) {
    return {
      ok: false,
      error: 'File này không phải bản sao lưu của Gemini Projects Extension.',
    };
  }

  if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Phiên bản sao lưu không được hỗ trợ (nhận: ${String(parsed.schemaVersion)}, cần: ${BACKUP_SCHEMA_VERSION}).`,
    };
  }

  if (parsed.scope !== 'all' && parsed.scope !== 'project') {
    return { ok: false, error: 'Trường "scope" trong bản sao lưu không hợp lệ.' };
  }

  if (!Array.isArray(parsed.projects) || !Array.isArray(parsed.sources) || !Array.isArray(parsed.chats)) {
    return {
      ok: false,
      error: 'File sao lưu thiếu danh sách projects, sources hoặc chats.',
    };
  }

  for (let i = 0; i < parsed.projects.length; i++) {
    const p = parsed.projects[i];
    if (
      !isRecord(p) ||
      typeof p.id !== 'string' ||
      !p.id.trim() ||
      typeof p.name !== 'string' ||
      typeof p.instructions !== 'string'
    ) {
      return { ok: false, error: `Project ở vị trí #${i + 1} bị thiếu trường bắt buộc (id, name, instructions).` };
    }
  }

  let binaryCount = 0;
  for (let i = 0; i < parsed.sources.length; i++) {
    const s = parsed.sources[i];
    if (
      !isRecord(s) ||
      typeof s.id !== 'string' ||
      typeof s.projectId !== 'string' ||
      typeof s.name !== 'string' ||
      !VALID_CATEGORIES.has(s.category as SourceCategory) ||
      !VALID_KINDS.has(s.kind as SourceKind) ||
      typeof s.enabled !== 'boolean' ||
      typeof s.extractedText !== 'string'
    ) {
      return { ok: false, error: `Source ở vị trí #${i + 1} không đúng định dạng schema.` };
    }
    if (s.blobBase64 !== undefined && typeof s.blobBase64 !== 'string') {
      return { ok: false, error: `Dữ liệu nhị phân (blobBase64) của Source "${s.name}" không hợp lệ.` };
    }
    if (s.kind === 'binary') {
      binaryCount += 1;
    }
  }

  for (let i = 0; i < parsed.chats.length; i++) {
    const c = parsed.chats[i];
    if (
      !isRecord(c) ||
      typeof c.id !== 'string' ||
      typeof c.projectId !== 'string' ||
      typeof c.chatId !== 'string' ||
      typeof c.url !== 'string' ||
      typeof c.title !== 'string'
    ) {
      return { ok: false, error: `Chat ở vị trí #${i + 1} không đúng định dạng schema.` };
    }
    if (c.isCustomTitle !== undefined && typeof c.isCustomTitle !== 'boolean') {
      return { ok: false, error: `Trường isCustomTitle của Chat ở vị trí #${i + 1} không hợp lệ.` };
    }
  }

  const payload = parsed as unknown as BackupPayloadV1;

  return {
    ok: true,
    payload,
    summary: {
      scope: payload.scope,
      exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : '',
      projectCount: payload.projects.length,
      sourceCount: payload.sources.length,
      binaryCount,
      chatCount: payload.chats.length,
      sizeBytes,
    },
  };
}

function deserializeSourceRecord(src: SerializedBackupSource, id: string, projectId: string): SourceRecord {
  const mimeType = src.mimeType || 'text/plain;charset=utf-8';
  let blob: Blob | undefined;
  if (src.blobBase64) {
    blob = base64ToBlob(src.blobBase64, mimeType);
  } else if (src.kind === 'text') {
    blob = new Blob([src.extractedText], { type: mimeType });
  }

  const now = Date.now();
  return {
    id,
    projectId,
    name: src.name,
    category: src.category,
    kind: src.kind,
    mimeType,
    size: typeof src.size === 'number' ? src.size : blob?.size ?? src.extractedText.length,
    enabled: src.enabled,
    extractedText: src.extractedText,
    blob,
    createdAt: typeof src.createdAt === 'number' ? src.createdAt : now,
    updatedAt: typeof src.updatedAt === 'number' ? src.updatedAt : now,
  };
}

function pickUniqueProjectName(desired: string, existingNamesLower: Set<string>): string {
  const base = desired.trim() || 'Project mới';
  if (!existingNamesLower.has(base.toLowerCase())) {
    existingNamesLower.add(base.toLowerCase());
    return base;
  }

  let candidate = `${base} (Bản sao)`;
  let counter = 2;
  while (existingNamesLower.has(candidate.toLowerCase())) {
    candidate = `${base} (Bản sao ${counter++})`;
  }
  existingNamesLower.add(candidate.toLowerCase());
  return candidate;
}

export async function importBackupPayload(
  payload: BackupPayloadV1,
  mode: ImportMode,
  database: GeminiProjectsDB = db,
): Promise<ImportResult> {
  const renamedProjects: string[] = [];
  let projectsImported = 0;
  let sourcesImported = 0;
  let chatsImported = 0;

  await database.transaction(
    'rw',
    database.projects,
    database.sources,
    database.chats,
    database.settings,
    async () => {
      const now = Date.now();

      if (mode === 'overwrite') {
        await database.sources.clear();
        await database.chats.clear();
        await database.projects.clear();

        for (const p of payload.projects) {
          await database.projects.put({
            id: p.id,
            name: p.name.trim() || 'Project mới',
            instructions: p.instructions,
            createdAt: typeof p.createdAt === 'number' ? p.createdAt : now,
            updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : now,
          });
          projectsImported += 1;
        }

        for (const s of payload.sources) {
          await database.sources.put(deserializeSourceRecord(s, s.id, s.projectId));
          sourcesImported += 1;
        }

        for (const c of payload.chats) {
          await database.chats.put({
            id: c.id,
            projectId: c.projectId,
            chatId: c.chatId,
            url: normalizeGeminiChatUrl(c.url) ?? c.url,
            title: c.title,
            ...(c.isCustomTitle === true ? { isCustomTitle: true } : {}),
            createdAt: typeof c.createdAt === 'number' ? c.createdAt : now,
            updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : now,
          });
          chatsImported += 1;
        }

        if (payload.settings) {
          if (typeof payload.settings.maxAttachments === 'number') {
            const safe = Math.max(1, Math.min(20, Math.floor(payload.settings.maxAttachments)));
            await database.settings.put({ key: 'max_attachments', value: safe });
          }
          if (typeof payload.settings.checkpointPrompt === 'string' && payload.settings.checkpointPrompt.trim()) {
            await database.settings.put({
              key: 'checkpoint_prompt',
              value: payload.settings.checkpointPrompt.trim(),
            });
          }
        }
        return;
      }

      // Merge mode: preserve existing data and avoid ID / project name collisions.
      const existingProjects = await database.projects.toArray();
      const existingProjectIds = new Set(existingProjects.map((p) => p.id));
      const existingNamesLower = new Set(existingProjects.map((p) => p.name.trim().toLowerCase()));
      const existingSourceIds = new Set((await database.sources.toArray()).map((s) => s.id));
      const existingChatIds = new Set((await database.chats.toArray()).map((c) => c.id));

      const projectIdMap = new Map<string, string>();

      for (const p of payload.projects) {
        const nextProjectId = existingProjectIds.has(p.id) ? makeId('proj') : p.id;
        existingProjectIds.add(nextProjectId);
        projectIdMap.set(p.id, nextProjectId);

        const nextName = pickUniqueProjectName(p.name, existingNamesLower);
        if (nextName !== p.name.trim()) {
          renamedProjects.push(`${p.name} → ${nextName}`);
        }

        await database.projects.put({
          id: nextProjectId,
          name: nextName,
          instructions: p.instructions,
          createdAt: typeof p.createdAt === 'number' ? p.createdAt : now,
          updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : now,
        });
        projectsImported += 1;
      }

      for (const s of payload.sources) {
        const mappedProjectId = projectIdMap.get(s.projectId);
        if (!mappedProjectId) continue;
        const nextSourceId = existingSourceIds.has(s.id) ? makeId('src') : s.id;
        existingSourceIds.add(nextSourceId);

        await database.sources.put(deserializeSourceRecord(s, nextSourceId, mappedProjectId));
        sourcesImported += 1;
      }

      for (const c of payload.chats) {
        const mappedProjectId = projectIdMap.get(c.projectId);
        if (!mappedProjectId) continue;
        const nextChatId = existingChatIds.has(c.id) ? makeId('chat') : c.id;
        existingChatIds.add(nextChatId);

        await database.chats.put({
          id: nextChatId,
          projectId: mappedProjectId,
          chatId: c.chatId,
          url: normalizeGeminiChatUrl(c.url) ?? c.url,
          title: c.title,
          ...(c.isCustomTitle === true ? { isCustomTitle: true } : {}),
          createdAt: typeof c.createdAt === 'number' ? c.createdAt : now,
          updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : now,
        });
        chatsImported += 1;
      }
    },
  );

  return {
    projectsImported,
    sourcesImported,
    chatsImported,
    renamedProjects,
  };
}
