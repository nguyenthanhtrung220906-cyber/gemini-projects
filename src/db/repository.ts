import { DEFAULT_CHECKPOINT_PROMPT } from '../core/checkpointPrompt';
import { cleanGeminiChatTitle } from '../shared/chatTitle';
import { normalizeGeminiChatUrl } from '../shared/geminiUrl';
import type { ChatTitleUpdateItem } from '../shared/types';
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

/**
 * Looks up which Project owns the given Gemini chatId.
 * If multiple projects linked the same chatId, prefers preferredProjectId if present,
 * otherwise returns the most recently updated link.
 */
export async function findChatOwnerProjectId(
  chatId: string,
  preferredProjectId?: string | null,
  database: GeminiProjectsDB = db,
): Promise<string | null> {
  if (!chatId) return null;
  const rows = await database.chats.where('chatId').equals(chatId).toArray();
  if (rows.length === 0) return null;
  if (preferredProjectId && rows.some((r) => r.projectId === preferredProjectId)) {
    return preferredProjectId;
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
  return rows[0].projectId;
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
  const cleanedIncoming = cleanGeminiChatTitle(input.title);
  const rawTrimmed = input.title.trim() || 'Chat mới';

  return database.transaction('rw', database.chats, database.projects, async () => {
    const existing = await database.chats
      .where('[projectId+chatId]')
      .equals([input.projectId, input.chatId])
      .first();

    if (existing) {
      let nextTitle = existing.title;
      if (existing.isCustomTitle !== true) {
        if (cleanedIncoming) {
          nextTitle = cleanedIncoming;
        } else if (!existing.title) {
          nextTitle = rawTrimmed;
        }
      }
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
      title: cleanedIncoming ?? rawTrimmed,
      isCustomTitle: false,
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
  await database.chats.update(id, {
    title: trimmed,
    isCustomTitle: true,
    updatedAt: Date.now(),
  });
}

/**
 * Updates linked chat records matching chatId with a cleaned auto-synced title.
 * Never overwrites titles explicitly renamed by the user (isCustomTitle === true).
 */
export async function syncChatTitleByChatId(
  chatId: string,
  rawTitle: string,
  database: GeminiProjectsDB = db,
): Promise<ChatTitleUpdateItem[]> {
  const cleaned = cleanGeminiChatTitle(rawTitle);
  if (!chatId || !cleaned) {
    return [];
  }

  const now = Date.now();
  return database.transaction('rw', database.chats, async () => {
    const matches = await database.chats.where('chatId').equals(chatId).toArray();
    const updates: ChatTitleUpdateItem[] = [];

    for (const row of matches) {
      if (row.isCustomTitle === true || row.title === cleaned) {
        continue;
      }
      await database.chats.update(row.id, { title: cleaned, updatedAt: now });
      updates.push({
        id: row.id,
        projectId: row.projectId,
        chatId: row.chatId,
        title: cleaned,
      });
    }

    return updates;
  });
}

/**
 * Batch-updates linked chat records from passive sidebar title entries.
 * Never overwrites titles explicitly renamed by the user (isCustomTitle === true).
 */
export async function syncMultipleChatTitles(
  entries: Array<{ chatId: string; title: string }>,
  database: GeminiProjectsDB = db,
): Promise<ChatTitleUpdateItem[]> {
  const cleanedMap = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.chatId || cleanedMap.has(entry.chatId)) continue;
    const cleaned = cleanGeminiChatTitle(entry.title);
    if (cleaned) {
      cleanedMap.set(entry.chatId, cleaned);
    }
  }

  if (cleanedMap.size === 0) {
    return [];
  }

  const chatIds = Array.from(cleanedMap.keys());
  const now = Date.now();

  return database.transaction('rw', database.chats, async () => {
    const rows = await database.chats.where('chatId').anyOf(chatIds).toArray();
    const updates: ChatTitleUpdateItem[] = [];

    for (const row of rows) {
      if (row.isCustomTitle === true) {
        continue;
      }
      const nextTitle = cleanedMap.get(row.chatId);
      if (!nextTitle || row.title === nextTitle) {
        continue;
      }
      await database.chats.update(row.id, { title: nextTitle, updatedAt: now });
      updates.push({
        id: row.id,
        projectId: row.projectId,
        chatId: row.chatId,
        title: nextTitle,
      });
    }

    return updates;
  });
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
