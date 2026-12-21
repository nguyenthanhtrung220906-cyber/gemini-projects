// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type GeminiProjectsDB } from '../../db/database';
import {
  addSource,
  createProject,
  getCheckpointPrompt,
  getMaxAttachments,
  listProjectChats,
  listProjects,
  listSources,
  renameProjectChat,
  setCheckpointPrompt,
  setMaxAttachments,
  upsertProjectChat,
} from '../../db/repository';
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  exportAllDataToBackup,
  exportProjectToBackup,
  importBackupPayload,
  validateBackupJson,
} from '../backup';

describe('backup engine', () => {
  let dbA: GeminiProjectsDB;
  let dbB: GeminiProjectsDB;

  beforeEach(() => {
    const seed = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    dbA = createDatabase(`backup_a_${seed}`);
    dbB = createDatabase(`backup_b_${seed}`);
  });

  afterEach(async () => {
    await dbA.delete();
    await dbB.delete();
  });

  it('exports and restores full backup including Base64 binary blobs and settings (overwrite mode)', async () => {
    const proj = await createProject({ name: 'Dự án A', instructions: 'Quy tắc A' }, dbA);
    await addSource(
      {
        projectId: proj.id,
        name: 'spec.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown;charset=utf-8',
        size: 12,
        extractedText: '# Spec A',
      },
      dbA,
    );

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    await addSource(
      {
        projectId: proj.id,
        name: 'logo.png',
        category: 'core_doc',
        kind: 'binary',
        mimeType: 'image/png',
        size: pngBytes.byteLength,
        extractedText: '',
        blob: new Blob([pngBytes], { type: 'image/png' }),
      },
      dbA,
    );

    const createdChat = await upsertProjectChat(
      {
        projectId: proj.id,
        chatId: 'chat123',
        url: 'https://gemini.google.com/app/chat123?pli=1',
        title: 'Chat A',
      },
      dbA,
    );
    await renameProjectChat(createdChat.record.id, 'Chat A Custom', dbA);
    await setMaxAttachments(8, dbA);
    await setCheckpointPrompt('Prompt tùy chỉnh', dbA);

    const exported = await exportAllDataToBackup(dbA);
    expect(exported.binaryCount).toBe(1);
    expect(exported.sizeBytes).toBeGreaterThan(0);

    const validated = validateBackupJson(exported.jsonString);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.summary.scope).toBe('all');
    expect(validated.summary.binaryCount).toBe(1);

    // Seed dbB with dummy data to verify overwrite clears it cleanly.
    await createProject({ name: 'Old Dummy' }, dbB);

    const result = await importBackupPayload(validated.payload, 'overwrite', dbB);
    expect(result.projectsImported).toBe(1);
    expect(result.sourcesImported).toBe(2);
    expect(result.chatsImported).toBe(1);

    const restoredProjects = await listProjects(dbB);
    expect(restoredProjects.map((p) => p.name)).toEqual(['Dự án A']);
    const restoredSources = await listSources(restoredProjects[0].id, dbB);
    expect(restoredSources).toHaveLength(2);
    const restoredImg = restoredSources.find((s) => s.name === 'logo.png');
    expect(restoredImg?.blob).toBeDefined();
    expect(restoredImg?.blob?.size).toBe(pngBytes.byteLength);

    const restoredChats = await listProjectChats(restoredProjects[0].id, dbB);
    expect(restoredChats[0].url).toBe('https://gemini.google.com/app/chat123');
    expect(restoredChats[0].title).toBe('Chat A Custom');
    expect(restoredChats[0].isCustomTitle).toBe(true);
    expect(await getMaxAttachments(dbB)).toBe(8);
    expect(await getCheckpointPrompt(dbB)).toBe('Prompt tùy chỉnh');
  });

  it('exports single project and merges cleanly without ID or name collisions', async () => {
    const p1 = await createProject({ name: 'Core', instructions: 'Original' }, dbA);
    await addSource(
      {
        projectId: p1.id,
        name: 'doc.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown',
        size: 5,
        extractedText: 'hello',
      },
      dbA,
    );
    await upsertProjectChat(
      {
        projectId: p1.id,
        chatId: 'c1',
        url: 'https://gemini.google.com/app/c1',
        title: 'First Chat',
      },
      dbA,
    );

    const exported = await exportProjectToBackup(p1.id, dbA);
    expect(exported.payload.scope).toBe('project');

    const validated = validateBackupJson(exported.jsonString);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    // Merge into dbA itself -> must keep original AND create "(Bản sao)" with remapped IDs.
    const merged = await importBackupPayload(validated.payload, 'merge', dbA);
    expect(merged.projectsImported).toBe(1);
    expect(merged.sourcesImported).toBe(1);
    expect(merged.chatsImported).toBe(1);
    expect(merged.renamedProjects).toEqual(['Core → Core (Bản sao)']);

    const allProjects = await listProjects(dbA);
    expect(allProjects).toHaveLength(2);
    const copy = allProjects.find((p) => p.name === 'Core (Bản sao)')!;
    expect(copy.id).not.toBe(p1.id);
    expect(await listSources(copy.id, dbA)).toHaveLength(1);
    expect(await listProjectChats(copy.id, dbA)).toHaveLength(1);
  });

  it('strictly validates backup JSON schema and reports clear Vietnamese errors', () => {
    expect(validateBackupJson('{broken json').ok).toBe(false);
    expect(validateBackupJson(JSON.stringify({ app: 'other-app', schemaVersion: 1 })).ok).toBe(false);
    expect(
      validateBackupJson(JSON.stringify({ app: BACKUP_APP_ID, schemaVersion: 99, scope: 'all' })).ok,
    ).toBe(false);
    expect(
      validateBackupJson(
        JSON.stringify({
          app: BACKUP_APP_ID,
          schemaVersion: BACKUP_SCHEMA_VERSION,
          scope: 'all',
          exportedAt: '2026-12-21T00:00:00Z',
          projects: [{ id: 'p1', name: 'P', instructions: '' }],
          sources: [{ id: 's1', projectId: 'p1', name: 'bad', category: 'wrong', kind: 'text', enabled: true, extractedText: '' }],
          chats: [],
        }),
      ).ok,
    ).toBe(false);

    // Rejects invalid non-boolean isCustomTitle on chats.
    expect(
      validateBackupJson(
        JSON.stringify({
          app: BACKUP_APP_ID,
          schemaVersion: BACKUP_SCHEMA_VERSION,
          scope: 'all',
          exportedAt: '2026-12-21T00:00:00Z',
          projects: [{ id: 'p1', name: 'P', instructions: '' }],
          sources: [],
          chats: [{ id: 'c1', projectId: 'p1', chatId: 'abc', url: 'https://gemini.google.com/app/abc', title: 'T', isCustomTitle: 'yes' }],
        }),
      ).ok,
    ).toBe(false);

    // Legacy backups without isCustomTitle remain valid.
    expect(
      validateBackupJson(
        JSON.stringify({
          app: BACKUP_APP_ID,
          schemaVersion: BACKUP_SCHEMA_VERSION,
          scope: 'all',
          exportedAt: '2026-12-21T00:00:00Z',
          projects: [{ id: 'p1', name: 'P', instructions: '' }],
          sources: [],
          chats: [{ id: 'c1', projectId: 'p1', chatId: 'abc', url: 'https://gemini.google.com/app/abc', title: 'Legacy' }],
        }),
      ).ok,
    ).toBe(true);
  });
});
