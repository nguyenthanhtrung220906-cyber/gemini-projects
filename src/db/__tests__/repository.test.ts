import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKPOINT_PROMPT } from '../../core/checkpointPrompt';
import { createDatabase, type GeminiProjectsDB } from '../database';
import {
  addSource,
  createProject,
  deleteProject,
  deleteProjectChat,
  findChatOwnerProjectId,
  getCheckpointPrompt,
  listProjectChats,
  listProjects,
  listSources,
  moveSourceCategory,
  renameProjectChat,
  resetCheckpointPrompt,
  saveCheckpointWithRollingArchive,
  setCheckpointPrompt,
  syncChatTitleByChatId,
  syncMultipleChatTitles,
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
    expect(chats[0].isCustomTitle).toBe(true);

    // Upserting again must never overwrite a user-renamed title.
    const third = await upsertProjectChat(
      {
        projectId: proj.id,
        chatId: '5342afaf97f83ec2',
        url: 'https://gemini.google.com/u/1/app/5342afaf97f83ec2',
        title: 'Auto Generated Title',
      },
      database,
    );
    expect(third.record.title).toBe('PoC Milestone 1');

    await deleteProjectChat(chats[0].id, database);
    expect(await listProjectChats(proj.id, database)).toHaveLength(0);
  });

  it('auto-syncs titles via syncChatTitleByChatId and syncMultipleChatTitles while protecting isCustomTitle', async () => {
    const proj = await createProject({ name: 'Delta' }, database);

    const autoChat = await upsertProjectChat(
      {
        projectId: proj.id,
        chatId: 'auto_1',
        url: 'https://gemini.google.com/app/auto_1',
        title: 'hello',
      },
      database,
    );
    const customChat = await upsertProjectChat(
      {
        projectId: proj.id,
        chatId: 'custom_1',
        url: 'https://gemini.google.com/app/custom_1',
        title: 'draft',
      },
      database,
    );
    await renameProjectChat(customChat.record.id, 'Tên do người dùng đặt', database);

    // Generic title must be ignored.
    expect(await syncChatTitleByChatId('auto_1', 'Google Gemini', database)).toEqual([]);

    // Valid title updates unrenamed chat cleanly.
    const tabUpdates = await syncChatTitleByChatId('auto_1', 'Thử Nghiệm Kết Thúc - Google Gemini', database);
    expect(tabUpdates).toHaveLength(1);
    expect(tabUpdates[0].title).toBe('Thử Nghiệm Kết Thúc');

    // Renamed chat must stay untouched.
    expect(await syncChatTitleByChatId('custom_1', 'Auto From Tab - Google Gemini', database)).toEqual([]);

    // Batch sidebar sync updates unrenamed chat and skips custom-titled chat.
    const batchUpdates = await syncMultipleChatTitles(
      [
        { chatId: 'auto_1', title: 'Tiêu đề mới từ sidebar' },
        { chatId: 'custom_1', title: 'Ghi đè bị chặn' },
        { chatId: 'auto_1', title: 'Duplicate ignored' },
      ],
      database,
    );
    expect(batchUpdates).toHaveLength(1);
    expect(batchUpdates[0].title).toBe('Tiêu đề mới từ sidebar');

    const rows = await listProjectChats(proj.id, database);
    expect(rows.find((r) => r.id === autoChat.record.id)?.title).toBe('Tiêu đề mới từ sidebar');
    expect(rows.find((r) => r.id === customChat.record.id)?.title).toBe('Tên do người dùng đặt');
  });

  it('finds owning project for a chatId via findChatOwnerProjectId', async () => {
    const p1 = await createProject({ name: 'Project One' }, database);
    const p2 = await createProject({ name: 'Project Two' }, database);

    await upsertProjectChat(
      {
        projectId: p1.id,
        chatId: 'chat_shared',
        url: 'https://gemini.google.com/app/chat_shared',
        title: 'Shared',
      },
      database,
    );
    await upsertProjectChat(
      {
        projectId: p2.id,
        chatId: 'chat_p2_only',
        url: 'https://gemini.google.com/app/chat_p2_only',
        title: 'Only P2',
      },
      database,
    );

    expect(await findChatOwnerProjectId('chat_p2_only', p1.id, database)).toBe(p2.id);
    expect(await findChatOwnerProjectId('chat_shared', p1.id, database)).toBe(p1.id);
    expect(await findChatOwnerProjectId('unlinked_chat', p1.id, database)).toBeNull();
  });
});
