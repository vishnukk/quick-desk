import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DeskStore } from '../src/store'

test('captures multiline notes, recognizes links, and reopens the same database', () => {
  const directory = mkdtempSync(join(tmpdir(), 'quick-desk-test-'))
  try {
    const path = join(directory, 'desk.sqlite')
    const first = new DeskStore(path)
    first.capture('Run the build')
    const link = first.capture('https://example.com/build')
    first.update(link.id, { pinned: true })
    first.capture('Output:\n  first line\n  second line')
    first.setPreference('panelSize', '620x780')
    first.close()

    const reopened = new DeskStore(path)
    assert.equal(reopened.preference('panelSize'), '620x780')
    const entries = reopened.list()
    assert.equal(entries[0].kind, 'link')
    assert.equal(entries[0].pinned, true)
    assert.equal(entries.find(entry => entry.kind === 'note')?.body, 'Output:\n  first line\n  second line')
    assert.ok(entries.some(entry => entry.kind === 'task'))
    reopened.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('reschedules, cancels on completion, and preserves a completion note on reopen', () => {
  const store = new DeskStore(':memory:')
  try {
    const task = store.capture('Check the release')
    const now = Date.now()
    store.update(task.id, { reminderAt: now + 1000 })
    store.update(task.id, { reminderAt: now + 2000 })
    assert.equal(store.due(now + 1000).length, 0)
    assert.equal(store.due(now + 2000)[0].id, task.id)
    store.update(task.id, { completed: true, completionNote: 'Verified with QA' })
    assert.equal(store.due(now + 3000).length, 0)
    store.update(task.id, { completed: false })
    assert.equal(store.list()[0].reminderAt, null)
    assert.equal(store.list()[0].completionNote, 'Verified with QA')
  } finally {
    store.close()
  }
})

test('delivers a reminder once and accepts a later snooze', () => {
  const store = new DeskStore(':memory:')
  try {
    const task = store.capture('Reply to Sam')
    const now = Date.now()
    store.update(task.id, { reminderAt: now + 1000 })
    assert.equal(store.markNotified(task.id, now + 1000), true)
    assert.equal(store.markNotified(task.id, now + 1000), false)
    assert.equal(store.due(now + 99_000).length, 0)
    store.update(task.id, { reminderAt: now + 2000 })
    assert.equal(store.due(now + 2000)[0].id, task.id)
    store.remove(task.id)
    assert.equal(store.due(now + 2000).length, 0)
  } finally {
    store.close()
  }
})
