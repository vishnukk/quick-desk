import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

type Preference = 'shortcut' | 'panelSize'

export type Kind = 'task' | 'note' | 'link'

export interface TaskGroup {
  id: string
  name: string
}

export interface Entry {
  id: string
  kind: Kind
  groupId: string | null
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
  groupId?: string | null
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
    this.database = new DatabaseSync(path, { enableForeignKeyConstraints: true })
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS task_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE
      );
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
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const groupColumn = this.database.prepare("SELECT name FROM pragma_table_info('entries') WHERE name = 'groupId'").get()
      if (!groupColumn) {
        this.database.exec('ALTER TABLE entries ADD COLUMN groupId TEXT REFERENCES task_groups(id) ON DELETE CASCADE')
      }
      this.database.exec('CREATE INDEX IF NOT EXISTS entries_group ON entries(groupId); COMMIT;')
    } catch (error) {
      this.database.exec('ROLLBACK')
      this.database.close()
      throw error
    }
  }

  listGroups(): TaskGroup[] {
    return this.database.prepare('SELECT id, name FROM task_groups ORDER BY name, id')
      .all().map(row => ({ id: String(row.id), name: String(row.name) }))
  }

  createGroup(value: string): TaskGroup {
    const name = value.trim()
    if (!name || name.length > 80) throw new Error('Enter a group name of 1 to 80 characters.')
    const group = { id: randomUUID(), name }
    const result = this.database.prepare('INSERT INTO task_groups (id, name) VALUES (?, ?) ON CONFLICT(name) DO NOTHING')
      .run(group.id, group.name)
    if (!result.changes) throw new Error('A group with that name already exists.')
    return group
  }

  removeGroup(id: string): string[] {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const removed = this.database.prepare('SELECT id FROM entries WHERE groupId = ?').all(id)
      this.database.prepare('DELETE FROM task_groups WHERE id = ?').run(id)
      this.database.exec('COMMIT')
      return removed.map(row => String(row.id))
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  private groupFor(kind: Kind, groupId: string | null): string | null {
    if (groupId === null) return null
    if (kind !== 'task') throw new Error('Groups are for to-dos.')
    if (!this.database.prepare('SELECT id FROM task_groups WHERE id = ?').get(groupId)) {
      throw new Error('This group no longer exists.')
    }
    return groupId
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

  capture(value: string, kind?: Kind, groupId: string | null = null): Entry {
    const body = value.trim()
    if (!body) throw new Error('Enter something to save.')
    const resolvedKind = kind ?? (webUrl(body) ? 'link' : body.includes('\n') ? 'note' : 'task')
    if (resolvedKind === 'link' && !webUrl(body)) throw new Error('Enter an HTTP or HTTPS link.')
    const id = randomUUID()
    this.database.prepare(
      'INSERT INTO entries (id, kind, body, createdAt, groupId) VALUES (?, ?, ?, ?, ?)'
    ).run(id, resolvedKind, body, Date.now(), resolvedKind === 'task' ? this.groupFor(resolvedKind, groupId) : null)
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
    const groupId = patch.groupId === undefined ? entry.groupId : this.groupFor(entry.kind, patch.groupId)
    const notifiedAt = wantsReminder || reminderAt === null ? null : entry.notifiedAt

    this.database.prepare(`
      UPDATE entries SET body = ?, details = ?, completionNote = ?, pinned = ?,
        completedAt = ?, reminderAt = ?, notifiedAt = ?, groupId = ? WHERE id = ?
    `).run(
      body, patch.details ?? entry.details, patch.completionNote ?? entry.completionNote,
      Number(patch.pinned ?? entry.pinned), completedAt, reminderAt, notifiedAt, groupId, id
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
