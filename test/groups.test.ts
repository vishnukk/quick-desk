import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { DeskStore } from '../src/store'

test('migrates existing entries and persists task groups across restarts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'quick-desk-groups-'))
  const path = join(directory, 'desk.sqlite')
  try {
    const old = new DatabaseSync(path)
    old.exec(`
      CREATE TABLE entries (id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '', completionNote TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL,
        completedAt INTEGER, reminderAt INTEGER, notifiedAt INTEGER);
      INSERT INTO entries (id, kind, body, createdAt) VALUES ('old', 'task', 'Existing task', 1);
    `)
    old.close()
    const store = new DeskStore(path)
    const group = store.createGroup('  Work  ')
    assert.equal(store.get('old').groupId, null)
    store.update('old', { groupId: group.id })
    assert.throws(() => store.createGroup('work'))
    store.close()

    const reopened = new DeskStore(path)
    assert.deepEqual(reopened.listGroups(), [group])
    assert.equal(reopened.get('old').groupId, group.id)
    reopened.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('deleting a group removes all its tasks and reminders only', () => {
  const store = new DeskStore(':memory:')
  try {
    const group = store.createGroup('Work')
    const other = store.createGroup('Home')
    const task = store.capture('Open task', 'task', group.id)
    store.update(task.id, { reminderAt: Date.now() + 60_000 })
    const completed = store.capture('Finished task', 'task', group.id)
    store.update(completed.id, { completed: true })
    const independent = store.capture('Keep this', 'task', other.id)
    const note = store.capture('Keep this note', 'note', group.id)
    assert.equal(note.groupId, null)
    assert.throws(() => store.update(note.id, { groupId: group.id }))
    assert.deepEqual(new Set(store.removeGroup(group.id)), new Set([task.id, completed.id]))
    assert.deepEqual(new Set(store.list().map(entry => entry.id)), new Set([independent.id, note.id]))
    assert.deepEqual(store.listGroups(), [other])
    assert.deepEqual(store.due(Date.now() + 120_000), [])
    assert.throws(() => store.capture('Stale group', 'task', group.id))
  } finally {
    store.close()
  }
})
