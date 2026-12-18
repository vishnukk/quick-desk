import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

type Preference = 'shortcut' | 'panelSize'

export type Kind = 'task' | 'note' | 'link'

export interface Entry {
  id: string
  kind: Kind
  body: string
  details: string
  completionNote: string
  pinned: boolean
  createdAt: number
  completedAt: number | null
  reminderAt: number | null
  notifiedAt: number | null
}

export interface EntryPatch {
  body?: string
  details?: string
  completionNote?: string
  pinned?: boolean
  completed?: boolean
  reminderAt?: number | null
}

export function webUrl(value: string): URL | null {
  if (/\s/.test(value)) return null
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? url : null
  } catch {
    return null
  }
}

function toEntry(row: Record<string, unknown>): Entry {
  return { ...row, pinned: Boolean(row.pinned) } as Entry
}

export class DeskStore {
  private readonly database: DatabaseSync

  constructor(path: string) {
    this.database = new DatabaseSync(path)
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('task', 'note', 'link')),
        body TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        completionNote TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0,
        createdAt INTEGER NOT NULL,
        completedAt INTEGER,
        reminderAt INTEGER,
        notifiedAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS preferences (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
  }

  preference(key: Preference): string | undefined {
    const row = this.database.prepare('SELECT value FROM preferences WHERE key = ?').get(key)
    return row?.value as string | undefined
  }

  setPreference(key: Preference, value: string): void {
    this.database.prepare('INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)').run(key, value)
  }

  close(): void {
    this.database.close()
  }

  list(): Entry[] {
    return this.database.prepare(
      'SELECT * FROM entries ORDER BY pinned DESC, createdAt DESC, rowid DESC'
    ).all().map(toEntry)
  }

  get(id: string): Entry {
    const row = this.database.prepare('SELECT * FROM entries WHERE id = ?').get(id)
    if (!row) throw new Error('This item no longer exists.')
    return toEntry(row)
  }

  capture(value: string, kind?: Kind): Entry {
    const body = value.trim()
    if (!body) throw new Error('Enter something to save.')
    const resolvedKind = kind ?? (webUrl(body) ? 'link' : body.includes('\n') ? 'note' : 'task')
    if (resolvedKind === 'link' && !webUrl(body)) throw new Error('Enter an HTTP or HTTPS link.')
    const id = randomUUID()
    this.database.prepare(
      'INSERT INTO entries (id, kind, body, createdAt) VALUES (?, ?, ?, ?)'
    ).run(id, resolvedKind, body, Date.now())
    return this.get(id)
  }

  update(id: string, patch: EntryPatch): Entry {
    const entry = this.get(id)
    const body = patch.body?.trim() ?? entry.body
    if (!body) throw new Error('Enter something to save.')
    if (entry.kind === 'link' && !webUrl(body)) throw new Error('Enter an HTTP or HTTPS link.')
    const completedAt = patch.completed === undefined
      ? entry.completedAt
      : patch.completed ? entry.completedAt ?? Date.now() : null
    const wantsReminder = patch.reminderAt !== undefined
    const reminderAt = entry.kind === 'task' && completedAt === null
      ? wantsReminder ? patch.reminderAt ?? null : entry.reminderAt
      : null
    if (wantsReminder && reminderAt !== null &&
        (!Number.isSafeInteger(reminderAt) || reminderAt <= Date.now())) {
      throw new Error('Choose a reminder time in the future.')
    }
    const notifiedAt = wantsReminder || reminderAt === null ? null : entry.notifiedAt

    this.database.prepare(`
      UPDATE entries SET body = ?, details = ?, completionNote = ?, pinned = ?,
        completedAt = ?, reminderAt = ?, notifiedAt = ? WHERE id = ?
    `).run(
      body, patch.details ?? entry.details, patch.completionNote ?? entry.completionNote,
      Number(patch.pinned ?? entry.pinned), completedAt, reminderAt, notifiedAt, id
    )
    return this.get(id)
  }

  remove(id: string): void {
    this.database.prepare('DELETE FROM entries WHERE id = ?').run(id)
  }

  due(now: number): Entry[] {
    return this.database.prepare(`
      SELECT * FROM entries WHERE completedAt IS NULL AND notifiedAt IS NULL
        AND reminderAt <= ? ORDER BY reminderAt
    `).all(now).map(toEntry)
  }

  markNotified(id: string, reminderAt: number): boolean {
    const result = this.database.prepare(`
      UPDATE entries SET notifiedAt = ?
      WHERE id = ? AND reminderAt = ? AND completedAt IS NULL AND notifiedAt IS NULL
    `).run(Date.now(), id, reminderAt)
    return result.changes === 1
  }

  unmarkNotified(id: string, reminderAt: number): void {
    this.database.prepare(
      'UPDATE entries SET notifiedAt = NULL WHERE id = ? AND reminderAt = ?'
    ).run(id, reminderAt)
  }
}
