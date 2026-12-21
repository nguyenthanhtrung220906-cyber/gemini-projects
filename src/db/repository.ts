import { DEFAULT_CHECKPOINT_PROMPT } from '../core/checkpointPrompt';
import { normalizeGeminiChatUrl } from '../shared/geminiUrl';
import {
  db,
  type GeminiProjectsDB,
  type ProjectChatRecord,
  type ProjectRecord,
  type SourceCategory,
  type SourceKind,
  type SourceRecord,
} from './database';

export const DEFAULT_MAX_ATTACHMENTS = 10;
const SETTING_KEY_MAX_ATTACHMENTS = 'max_attachments';
const SETTING_KEY_ACTIVE_PROJECT_ID = 'active_project_id';
const SETTING_KEY_CHECKPOINT_PROMPT = 'checkpoint_prompt';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export async function listProjects(database: GeminiProjectsDB = db): Promise<ProjectRecord[]> {
  const rows = await database.projects.toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export async function getProject(
  id: string,
  database: GeminiProjectsDB = db,
): Promise<ProjectRecord | undefined> {
  return database.projects.get(id);
}

export async function createProject(
  input: { name: string; instructions?: string },
  database: GeminiProjectsDB = db,
): Promise<ProjectRecord> {
  const now = Date.now();
  const project: ProjectRecord = {
    id: makeId('proj'),
    name: input.name.trim() || 'Project mới',
    instructions: input.instructions ?? '',
    createdAt: now,
    updatedAt: now,
  };
  await database.projects.add(project);
  return project;
}

export async function updateProject(
  id: string,
  patch: { name?: string; instructions?: string },
  database: GeminiProjectsDB = db,
): Promise<ProjectRecord | null> {
  const existing = await database.projects.get(id);
  if (!existing) return null;

  const updated: ProjectRecord = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
    instructions: patch.instructions !== undefined ? patch.instructions : existing.instructions,
    updatedAt: Date.now(),
  };
  await database.projects.put(updated);
  return updated;
}

export async function deleteProject(id: string, database: GeminiProjectsDB = db): Promise<void> {
  await database.transaction('rw', database.projects, database.sources, database.chats, async () => {
    await database.sources.where('projectId').equals(id).delete();
    await database.chats.where('projectId').equals(id).delete();
    await database.projects.delete(id);
  });
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export async function listSources(
  projectId: string,
  database: GeminiProjectsDB = db,
): Promise<SourceRecord[]> {
  const rows = await database.sources.where('projectId').equals(projectId).toArray();
  return rows.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
}

export interface AddSourceInput {
  projectId: string;
  name: string;
  category: SourceCategory;
  kind: SourceKind;
  mimeType: string;
  size: number;
  enabled?: boolean;
  extractedText: string;
  blob?: Blob;
}

export async function addSource(
  input: AddSourceInput,
  database: GeminiProjectsDB = db,
): Promise<SourceRecord> {
  const now = Date.now();
  const record: SourceRecord = {
    id: makeId('src'),
    projectId: input.projectId,
    name: input.name,
    category: input.category,
    kind: input.kind,
    mimeType: input.mimeType,
    size: input.size,
    enabled: input.enabled ?? true,
    extractedText: input.extractedText,
    blob: input.blob,
    createdAt: now,
    updatedAt: now,
  };
  await database.sources.add(record);
  await database.projects.update(input.projectId, { updatedAt: now });
  return record;
}

export async function toggleSourceEnabled(
  id: string,
  enabled: boolean,
  database: GeminiProjectsDB = db,
): Promise<void> {
  const existing = await database.sources.get(id);
  if (!existing) return;
  const now = Date.now();
  await database.sources.update(id, { enabled, updatedAt: now });
  await database.projects.update(existing.projectId, { updatedAt: now });
}

export async function moveSourceCategory(
  id: string,
  category: SourceCategory,
  database: GeminiProjectsDB = db,
): Promise<void> {
  const existing = await database.sources.get(id);
  if (!existing) return;
  const now = Date.now();
  await database.sources.update(id, { category, updatedAt: now });
  await database.projects.update(existing.projectId, { updatedAt: now });
}

export async function deleteSource(id: string, database: GeminiProjectsDB = db): Promise<void> {
  const existing = await database.sources.get(id);
  if (!existing) return;
  await database.sources.delete(id);
  await database.projects.update(existing.projectId, { updatedAt: Date.now() });
}

/**
 * Rolling State Rule: archives (unchecks) all existing checkpoints in the same
 * project while keeping them in history, and saves the newly created checkpoint
 * as enabled (Current State).
 */
export async function saveCheckpointWithRollingArchive(
  projectId: string,
  name: string,
  extractedText: string,
  database: GeminiProjectsDB = db,
): Promise<SourceRecord> {
  const now = Date.now();
  const blob = new Blob([extractedText], { type: 'text/markdown;charset=utf-8' });
  const record: SourceRecord = {
    id: makeId('chk'),
    projectId,
    name,
    category: 'checkpoint',
    kind: 'text',
    mimeType: 'text/markdown;charset=utf-8',
    size: blob.size,
    enabled: true,
    extractedText,
    blob,
    createdAt: now,
    updatedAt: now,
  };

  await database.transaction('rw', database.sources, database.projects, async () => {
    const oldCheckpoints = await database.sources
      .where('[projectId+category]')
      .equals([projectId, 'checkpoint'])
      .toArray();

    for (const old of oldCheckpoints) {
      if (old.enabled) {
        await database.sources.update(old.id, { enabled: false, updatedAt: now });
      }
    }

    await database.sources.add(record);
    await database.projects.update(projectId, { updatedAt: now });
  });

  return record;
}

// ---------------------------------------------------------------------------
// Chats
// ---------------------------------------------------------------------------

export async function listProjectChats(
  projectId: string,
  database: GeminiProjectsDB = db,
): Promise<ProjectChatRecord[]> {
  const rows = await database.chats.where('projectId').equals(projectId).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function upsertProjectChat(
  input: {
    projectId: string;
    chatId: string;
    url: string;
    title: string;
  },
  database: GeminiProjectsDB = db,
): Promise<{ record: ProjectChatRecord; created: boolean }> {
  const canonicalUrl = normalizeGeminiChatUrl(input.url) ?? input.url;
  const now = Date.now();
  const cleanedTitle = input.title.trim() || 'Chat mới';

  return database.transaction('rw', database.chats, database.projects, async () => {
    const existing = await database.chats
      .where('[projectId+chatId]')
      .equals([input.projectId, input.chatId])
      .first();

    if (existing) {
      const nextTitle =
        cleanedTitle !== 'Chat mới' || !existing.title ? cleanedTitle : existing.title;
      const updated: ProjectChatRecord = {
        ...existing,
        url: canonicalUrl,
        title: nextTitle,
        updatedAt: now,
      };
      await database.chats.put(updated);
      await database.projects.update(input.projectId, { updatedAt: now });
      return { record: updated, created: false };
    }

    const record: ProjectChatRecord = {
      id: makeId('chat'),
      projectId: input.projectId,
      chatId: input.chatId,
      url: canonicalUrl,
      title: cleanedTitle,
      createdAt: now,
      updatedAt: now,
    };
    await database.chats.add(record);
    await database.projects.update(input.projectId, { updatedAt: now });
    return { record, created: true };
  });
}

export async function renameProjectChat(
  id: string,
  title: string,
  database: GeminiProjectsDB = db,
): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) return;
  await database.chats.update(id, { title: trimmed, updatedAt: Date.now() });
}

export async function deleteProjectChat(
  id: string,
  database: GeminiProjectsDB = db,
): Promise<void> {
  await database.chats.delete(id);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getMaxAttachments(database: GeminiProjectsDB = db): Promise<number> {
  const row = await database.settings.get(SETTING_KEY_MAX_ATTACHMENTS);
  const val = typeof row?.value === 'number' ? row.value : DEFAULT_MAX_ATTACHMENTS;
  return Math.max(1, Math.min(20, Math.floor(val)));
}

export async function setMaxAttachments(
  limit: number,
  database: GeminiProjectsDB = db,
): Promise<number> {
  const safe = Math.max(1, Math.min(20, Math.floor(limit)));
  await database.settings.put({ key: SETTING_KEY_MAX_ATTACHMENTS, value: safe });
  return safe;
}

export async function getActiveProjectId(database: GeminiProjectsDB = db): Promise<string | null> {
  const row = await database.settings.get(SETTING_KEY_ACTIVE_PROJECT_ID);
  return typeof row?.value === 'string' ? row.value : null;
}

export async function setActiveProjectId(
  projectId: string | null,
  database: GeminiProjectsDB = db,
): Promise<void> {
  if (projectId) {
    await database.settings.put({ key: SETTING_KEY_ACTIVE_PROJECT_ID, value: projectId });
  } else {
    await database.settings.delete(SETTING_KEY_ACTIVE_PROJECT_ID);
  }
}

export async function getCheckpointPrompt(database: GeminiProjectsDB = db): Promise<string> {
  const row = await database.settings.get(SETTING_KEY_CHECKPOINT_PROMPT);
  if (typeof row?.value === 'string' && row.value.trim()) {
    return row.value;
  }
  return DEFAULT_CHECKPOINT_PROMPT;
}

export async function setCheckpointPrompt(
  prompt: string,
  database: GeminiProjectsDB = db,
): Promise<string> {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return resetCheckpointPrompt(database);
  }
  await database.settings.put({ key: SETTING_KEY_CHECKPOINT_PROMPT, value: trimmed });
  return trimmed;
}

export async function resetCheckpointPrompt(database: GeminiProjectsDB = db): Promise<string> {
  await database.settings.delete(SETTING_KEY_CHECKPOINT_PROMPT);
  return DEFAULT_CHECKPOINT_PROMPT;
}
