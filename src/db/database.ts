import Dexie, { type Table } from 'dexie';

export type SourceCategory = 'core_doc' | 'checkpoint';
export type SourceKind = 'text' | 'docx' | 'binary';

export interface ProjectRecord {
  id: string;
  name: string;
  instructions: string;
  createdAt: number;
  updatedAt: number;
}

export interface SourceRecord {
  id: string;
  projectId: string;
  name: string;
  category: SourceCategory;
  kind: SourceKind;
  mimeType: string;
  size: number;
  enabled: boolean;
  extractedText: string;
  blob?: Blob;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectChatRecord {
  id: string;
  projectId: string;
  chatId: string;
  url: string;
  title: string;
  /** True only when the user explicitly renamed the chat inside Gemini Projects. */
  isCustomTitle?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

export class GeminiProjectsDB extends Dexie {
  projects!: Table<ProjectRecord, string>;
  sources!: Table<SourceRecord, string>;
  chats!: Table<ProjectChatRecord, string>;
  settings!: Table<SettingRecord, string>;

  constructor(name = 'gemini_projects_db') {
    super(name);
    this.version(1).stores({
      projects: 'id, updatedAt, createdAt',
      sources: 'id, projectId, [projectId+category], createdAt',
      chats: 'id, projectId, chatId, [projectId+chatId], createdAt',
      settings: 'key',
    });
  }
}

export function createDatabase(name?: string): GeminiProjectsDB {
  return new GeminiProjectsDB(name);
}

export const db = new GeminiProjectsDB();
