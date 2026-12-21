import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKPOINT_PROMPT } from '../../core/checkpointPrompt';
import { createDatabase, type GeminiProjectsDB } from '../database';
import {
  addSource,
  createProject,
  deleteProject,
  deleteProjectChat,
  getCheckpointPrompt,
  listProjectChats,
  listProjects,
  listSources,
  moveSourceCategory,
  renameProjectChat,
  resetCheckpointPrompt,
  saveCheckpointWithRollingArchive,
  setCheckpointPrompt,
  toggleSourceEnabled,
  updateProject,
  upsertProjectChat,
} from '../repository';

describe('Dexie repository', () => {
  let database: GeminiProjectsDB;

  beforeEach(() => {
    database = createDatabase(`test_db_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  });

  afterEach(async () => {
    await database.delete();
  });

  it('supports Project CRUD and cascading delete', async () => {
    const created = await createProject({ name: 'Alpha', instructions: 'Be strict' }, database);
    expect((await listProjects(database)).map((p) => p.id)).toEqual([created.id]);

    const updated = await updateProject(created.id, { name: 'Alpha v2' }, database);
    expect(updated?.name).toBe('Alpha v2');

    await addSource(
      {
        projectId: created.id,
        name: 'a.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown',
        size: 5,
        extractedText: 'hello',
      },
      database,
    );
    await upsertProjectChat(
      {
        projectId: created.id,
        chatId: 'c1',
        url: 'https://gemini.google.com/app/c1',
        title: 'Chat 1',
      },
      database,
    );

    await deleteProject(created.id, database);
    expect(await listProjects(database)).toHaveLength(0);
    expect(await listSources(created.id, database)).toHaveLength(0);
    expect(await listProjectChats(created.id, database)).toHaveLength(0);
  });

  it('applies Rolling Auto-Archive to checkpoints while preserving Core Docs states', async () => {
    const proj = await createProject({ name: 'Beta' }, database);

    // Core docs: one enabled, one disabled — neither should be touched by rolling archive.
    const coreEnabled = await addSource(
      {
        projectId: proj.id,
        name: 'core_on.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown',
        size: 10,
        enabled: true,
        extractedText: 'core on',
      },
      database,
    );
    const coreDisabled = await addSource(
      {
        projectId: proj.id,
        name: 'core_off.md',
        category: 'core_doc',
        kind: 'text',
        mimeType: 'text/markdown',
        size: 10,
        enabled: false,
        extractedText: 'core off',
      },
      database,
    );

    // Save chk1 -> enabled.
    const chk1 = await saveCheckpointWithRollingArchive(
      proj.id,
      'CHECKPOINT_2026-12-21_2100.md',
      'State 1',
      database,
    );
    let sources = await listSources(proj.id, database);
    expect(sources.find((s) => s.id === chk1.id)?.enabled).toBe(true);

    // Move an existing source into checkpoint and verify rolling archive unchecks both old checkpoints.
    await moveSourceCategory(coreDisabled.id, 'checkpoint', database);
    await toggleSourceEnabled(coreDisabled.id, true, database);
    await moveSourceCategory(coreDisabled.id, 'core_doc', database);
    await toggleSourceEnabled(coreDisabled.id, false, database);

    // Save chk2 -> archives chk1 (kept in history), enables chk2, preserves Core Docs.
    const chk2 = await saveCheckpointWithRollingArchive(
      proj.id,
      'CHECKPOINT_2026-12-21_2200.md',
      'State 2',
      database,
    );
    sources = await listSources(proj.id, database);
    expect(sources.filter((s) => s.category === 'checkpoint')).toHaveLength(2);
    expect(sources.find((s) => s.id === chk1.id)?.enabled).toBe(false);
    expect(sources.find((s) => s.id === chk2.id)?.enabled).toBe(true);
    expect(sources.find((s) => s.id === coreEnabled.id)?.enabled).toBe(true);
    expect(sources.find((s) => s.id === coreDisabled.id)?.enabled).toBe(false);
  });

  it('persists and resets custom checkpoint prompt template', async () => {
    expect(await getCheckpointPrompt(database)).toBe(DEFAULT_CHECKPOINT_PROMPT);
    await setCheckpointPrompt('Custom Checkpoint Prompt', database);
    expect(await getCheckpointPrompt(database)).toBe('Custom Checkpoint Prompt');
    const reset = await resetCheckpointPrompt(database);
    expect(reset).toBe(DEFAULT_CHECKPOINT_PROMPT);
    expect(await getCheckpointPrompt(database)).toBe(DEFAULT_CHECKPOINT_PROMPT);
  });

  it('deduplicates and normalizes URLs in upsertProjectChat, supports rename & delete', async () => {
    const proj = await createProject({ name: 'Gamma' }, database);

    const first = await upsertProjectChat(
      {
        projectId: proj.id,
        chatId: '5342afaf97f83ec2',
        url: 'https://gemini.google.com/u/1/app/5342afaf97f83ec2?pli=1',
        title: 'Chat mới',
      },
      database,
    );
    expect(first.created).toBe(true);
    expect(first.record.url).toBe('https://gemini.google.com/u/1/app/5342afaf97f83ec2');

    const second = await upsertProjectChat(
      {
        projectId: proj.id,
        chatId: '5342afaf97f83ec2',
        url: 'https://gemini.google.com/u/1/app/5342afaf97f83ec2?hl=vi',
        title: 'Xác nhận PoC',
      },
      database,
    );
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(first.record.id);
    expect(second.record.title).toBe('Xác nhận PoC');

    let chats = await listProjectChats(proj.id, database);
    expect(chats).toHaveLength(1);

    await renameProjectChat(chats[0].id, 'PoC Milestone 1', database);
    chats = await listProjectChats(proj.id, database);
    expect(chats[0].title).toBe('PoC Milestone 1');

    await deleteProjectChat(chats[0].id, database);
    expect(await listProjectChats(proj.id, database)).toHaveLength(0);
  });
});
