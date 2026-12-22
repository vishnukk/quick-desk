(() => {
  type DeskApi = import('./api').DeskApi
  type Entry = import('./store').Entry
  type EntryPatch = import('./store').EntryPatch
  type TaskGroup = import('./store').TaskGroup
  type Tab = 'tasks' | 'notes'
  type Kind = import('./store').Kind
  type ResizeEdge = import('./panel-resize').ResizeEdge

  const api = (window as unknown as { desk: DeskApi }).desk
  const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
  const capture = byId<HTMLTextAreaElement>('capture-text')
  const captureForm = byId<HTMLFormElement>('capture')
  const captureKind = byId<HTMLSelectElement>('capture-kind')
  const search = byId<HTMLInputElement>('search')
  const sheet = byId<HTMLDialogElement>('sheet')
  const sheetContent = byId('sheet-content')
  const captureGroup = byId<HTMLSelectElement>('capture-group')
  const status = byId('status')
  const statusActions = byId('status-actions')
  const shortDateTime = new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  })
  let entries: Entry[] = []
  let groups: TaskGroup[] = []
  let activeTab: Tab = 'tasks'
  let selectedGroup = ''
  const expandedCompleted = new Set<string>()
  const createGroupOption = 'create-group'
  let statusTimer: number | undefined

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, css = '', text = '') {
    const element = document.createElement(tag)
    if (css) element.className = css
    if (text) element.textContent = text
    return element
  }

  function displayError(error: unknown): void {
    const message = String(error).replace(/^Error: Error invoking remote method '[^']+': Error: /, '')
    if (sheet.open) byId('sheet-error').textContent = message
    else showStatus(message)
  }

  function button(text: string, css: string, action: () => void | Promise<void>, label?: string) {
    const element = node('button', css, text)
    element.type = 'button'
    if (label) {
      element.title = label
      element.setAttribute('aria-label', label)
    }
    element.addEventListener('click', async () => {
      try {
        await action()
      } catch (error) {
        displayError(error)
      }
    })
    return element
  }

  function showStatus(message = '', actions: HTMLButtonElement[] = []): void {
    window.clearTimeout(statusTimer)
    status.textContent = message
    statusActions.replaceChildren(...actions)
    if (message) statusTimer = window.setTimeout(() => showStatus(), actions.length ? 12_000 : 5_000)
  }

  function showSheet(title: string): HTMLElement {
    byId('sheet-title').textContent = title
    byId('sheet-error').textContent = ''
    sheetContent.replaceChildren()
    if (!sheet.open) sheet.showModal()
    return sheetContent
  }

  function field(label: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
    const wrapper = node('label', 'field', label)
    control.className = 'sheet-input'
    wrapper.append(control)
    return wrapper
  }

  function multiline(value: string, rows = 3): HTMLTextAreaElement {
    const textarea = node('textarea')
    textarea.value = value
    textarea.rows = rows
    textarea.maxLength = 32000
    return textarea
  }

  function submitButton(label: string) {
    const submit = node('button', 'primary', label)
    submit.type = 'submit'
    return submit
  }

  async function refresh(): Promise<void> {
    const [nextEntries, nextGroups] = await Promise.all([api.list(), api.listGroups()])
    entries = nextEntries
    groups = nextGroups
    if (!groups.some(group => group.id === selectedGroup)) selectedGroup = ''
    fillGroupOptions(captureGroup, selectedGroup)
    render()
  }

  async function save(id: string, patch: EntryPatch): Promise<void> {
    await api.update(id, patch)
    await refresh()
  }

  function edit(entry: Entry, focusCompletionNote = false): void {
    const isTask = entry.kind === 'task'
    const isDone = entry.completedAt !== null
    const content = showSheet(isTask ? 'To-do' : entry.kind === 'link' ? 'Quick link' : 'Quick note')
    const form = node('form', 'sheet-form')
    const body = multiline(entry.body, entry.kind === 'note' ? 6 : 2)
    const details = multiline(entry.details)
    const completionNote = multiline(entry.completionNote)
    const actions = node('div', 'sheet-actions')
    actions.append(button('Delete', 'ghost danger', () => removeEntry(entry)), submitButton('Save'))
    form.append(field(isTask ? 'Task' : entry.kind === 'link' ? 'URL' : 'Note', body))
    const editGroup = node('select')
    if (isTask) {
      fillGroupOptions(editGroup, entry.groupId ?? '', false)
      form.append(field('Group', editGroup), field('Task notes', details))
    }
    if (isTask && isDone) form.append(field('Completion note', completionNote))
    form.append(actions)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      try {
        await save(entry.id, {
          body: body.value, details: details.value, completionNote: completionNote.value,
          groupId: isTask ? editGroup.value || null : undefined
        })
        sheet.close()
        showStatus('Changes saved')
      } catch (error) {
        displayError(error)
      }
    })
    content.append(form)
    if (focusCompletionNote && isDone) completionNote.focus()
    else body.focus()
  }

  function confirmRemoval(title: string, message: string, action: () => Promise<void>, onCancel?: () => void): void {
    const content = showSheet(title)
    const actions = node('div', 'sheet-actions confirmation-actions')
    const cancel = button('Cancel', 'ghost', onCancel ?? (() => sheet.close()))
    const remove = button('Delete', 'danger-button', async () => {
      remove.disabled = true
      try {
        await action()
      } finally {
        remove.disabled = false
      }
    })
    actions.append(cancel, remove)
    content.append(node('p', 'confirmation-copy', message), actions)
    cancel.focus()
  }

  function removeEntry(entry: Entry): void {
    const label = { task: 'to-do', note: 'note', link: 'link' }[entry.kind]
    confirmRemoval('Delete ' + label + '?', 'This will permanently delete this ' + label + '.', async () => {
      await api.remove(entry.id)
      sheet.close()
      await refresh()
      showStatus('Item deleted')
    }, sheet.open ? () => edit(entry) : undefined)
  }

  function removeGroup(group: TaskGroup): void {
    const count = entries.filter(entry => entry.groupId === group.id).length
    const consequence = count === 0 ? 'This will permanently delete the empty group.'
      : 'This will permanently delete the group and its ' + count + (count === 1 ? ' to-do.' : ' to-dos.')
    confirmRemoval('Delete “' + group.name + '”?', consequence, async () => {
      await api.removeGroup(group.id)
      expandedCompleted.delete(group.id)
      sheet.close()
      await refresh()
      showStatus('Group deleted')
    })
  }

  function fillGroupOptions(select: HTMLSelectElement, value: string, allowCreate = true): void {
    const option = (label: string, key: string) => {
      const element = node('option', '', label)
      element.value = key
      return element
    }
    select.replaceChildren(option(allowCreate ? 'Group' : 'Ungrouped', ''), ...groups.map(group => option(group.name, group.id)))
    if (allowCreate) select.append(option('Create new group…', createGroupOption))
    select.value = value
  }

  function createGroup(): void {
    const content = showSheet('Create new group')
    const form = node('form', 'sheet-form')
    const name = node('input')
    name.required = true
    name.maxLength = 80
    const actions = node('div', 'sheet-actions confirmation-actions')
    actions.append(button('Cancel', 'ghost', () => sheet.close()), submitButton('Create group'))
    form.append(field('Group name', name), actions)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      const submit = actions.querySelector<HTMLButtonElement>('button[type="submit"]')!
      if (submit.disabled) return
      submit.disabled = true
      try {
        selectedGroup = (await api.createGroup(name.value)).id
        sheet.close()
        await refresh()
        capture.focus()
      } catch (error) {
        displayError(error)
      } finally {
        submit.disabled = false
      }
    })
    content.append(form)
    name.focus()
  }

  function dateInputValue(timestamp: number): string {
    const date = new Date(timestamp)
    const local = new Date(timestamp - date.getTimezoneOffset() * 60_000)
    return local.toISOString().slice(0, 16)
  }

  function reminder(entry: Entry): void {
    const content = showSheet('Remind me')
    const form = node('form', 'sheet-form')
    const date = node('input')
    date.type = 'datetime-local'
    date.required = true
    date.min = dateInputValue(Date.now())
    if (entry.reminderAt !== null) date.value = dateInputValue(entry.reminderAt)
    const setReminder = async (at: number | null) => {
      await save(entry.id, { reminderAt: at })
      sheet.close()
      showStatus(at === null ? 'Reminder cleared' : 'Reminder set')
    }
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(9, 0, 0, 0)
    const presets = node('div', 'preset-list')
    presets.append(
      button('In 30 min', 'ghost', () => setReminder(Date.now() + 30 * 60_000)),
      button('In 1 hour', 'ghost', () => setReminder(Date.now() + 60 * 60_000)),
      button('Tomorrow, 9 AM', 'ghost', () => setReminder(tomorrow.getTime()))
    )
    const actions = node('div', 'sheet-actions')
    if (entry.reminderAt !== null) actions.append(button('Clear reminder', 'ghost', () => setReminder(null)))
    else actions.append(node('span'))
    actions.append(submitButton('Set reminder'))
    form.append(presets, field('Date and time', date), actions)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      try {
        await setReminder(new Date(date.value).getTime())
      } catch (error) {
        displayError(error)
      }
    })
    content.append(form)
    presets.querySelector('button')?.focus()
  }

  async function complete(entry: Entry): Promise<void> {
    if (entry.completedAt !== null) {
      await save(entry.id, { completed: false })
      showStatus('To-do reopened')
      return
    }

    await save(entry.id, { completed: true })
    showStatus('Completed', [
      button('Add note', 'text-button', () => {
        const current = entries.find(item => item.id === entry.id)
        if (current) edit(current, true)
      }),
      button('Undo', 'text-button', async () => {
        const future = entry.reminderAt !== null && entry.reminderAt > Date.now()
        await save(entry.id, { completed: false, reminderAt: future ? entry.reminderAt : null })
        showStatus('Completion undone')
      })
    ])
  }

  function makeRow(entry: Entry): HTMLLIElement {
    const task = entry.kind === 'task'
    const done = entry.completedAt !== null
    const row = node('li', done ? 'entry done' : 'entry')
    row.dataset.id = entry.id
    const title = entry.body.split('\n')[0]
    if (task) {
      row.append(button(done ? '✓' : '', done ? 'entry-control check checked' : 'entry-control check',
        () => complete(entry), done ? 'Reopen to-do' : 'Complete to-do'))
    } else {
      const icon = node('span', 'entry-control kind-icon', entry.kind === 'link' ? '↗' : '≡')
      icon.setAttribute('aria-hidden', 'true')
      row.append(icon)
    }

    const body = node('div', 'entry-body')
    body.append(button(title, 'entry-title', () => edit(entry), 'Edit ' + title))
    const subtitle = []
    if (entry.completedAt !== null) subtitle.push(shortDateTime.format(entry.completedAt))
    if (entry.completionNote && done) subtitle.push(entry.completionNote)
    if (entry.reminderAt !== null && !done) {
      const label = entry.notifiedAt !== null ? 'Reminded' : entry.reminderAt < Date.now() ? 'Reminder due' : 'Reminder'
      subtitle.push(label + ' · ' + shortDateTime.format(entry.reminderAt))
    } else if (task && !done && entry.details) subtitle.push(entry.details)
    if (entry.kind === 'note') {
      const preview = entry.body.split('\n').slice(1).join(' ').trim()
      if (preview) subtitle.push(preview)
    }
    if (entry.pinned) subtitle.push('Pinned')
    if (subtitle.length) body.append(node('div', 'entry-subtitle', subtitle.join(' · ')))
    row.append(body)

    if (task && !done) {
      const bell = button('', 'entry-action reminder-action', () => reminder(entry),
        entry.reminderAt === null ? 'Set reminder' : 'Edit reminder')
      bell.append(node('span', 'bell-icon'))
      row.append(bell)
    }
    if (!task) {
      row.append(button(entry.pinned ? 'Unpin' : 'Pin', 'entry-action',
        () => save(entry.id, { pinned: !entry.pinned })))
      row.append(button('Copy', 'entry-action', async () => {
        await api.copy(entry.id)
        showStatus('Copied')
      }))
      if (entry.kind === 'link') row.append(button('Open ↗', 'entry-action', () => api.openLink(entry.id), 'Open link'))
    }
    row.append(button('Delete', 'entry-action delete-action', () => removeEntry(entry),
      'Delete ' + (task ? 'to-do' : entry.kind)))
    return row
  }

  function fill(list: HTMLElement, values: Entry[], empty?: string): void {
    list.replaceChildren(...values.map(makeRow))
    if (!values.length && empty) list.append(node('li', 'empty', empty))
  }

  function taskSection(group: TaskGroup | null, tasks: Entry[], searching: boolean): HTMLElement {
    const section = node('section', 'task-group')
    const key = group?.id ?? ''
    const heading = node('div', 'group-heading')
    heading.append(node('h3', '', group?.name ?? 'Ungrouped'))
    if (group) heading.append(button('Delete group', 'text-button delete-action', () => removeGroup(group)))
    section.append(heading)
    const open = tasks.filter(task => task.completedAt === null)
    const done = tasks.filter(task => task.completedAt !== null)
    const list = node('ul', 'entries')
    fill(list, open, 'No open to-dos.')
    section.append(list)
    if (done.length) {
      const completed = node('details')
      completed.open = searching || expandedCompleted.has(key)
      completed.addEventListener('toggle', () => {
        if (searching) return
        if (completed.open) expandedCompleted.add(key)
        else expandedCompleted.delete(key)
      })
      const completedList = node('ul', 'entries')
      fill(completedList, done)
      completed.append(node('summary', '', 'Completed (' + done.length + ')'), completedList)
      section.append(completed)
    }
    return section
  }

  function render(): void {
    const query = search.value.trim().toLowerCase()
    const matches = (entry: Entry) =>
      [entry.body, entry.details, entry.completionNote].some(value => value.toLowerCase().includes(query))
    const tasks = entries.filter(entry => entry.kind === 'task')
    const ungrouped = tasks.filter(task => task.groupId === null && matches(task))
    const groupSections = []
    if (ungrouped.length) groupSections.push(taskSection(null, ungrouped, Boolean(query)))
    for (const group of groups) {
      const nameMatches = group.name.toLowerCase().includes(query)
      const members = tasks.filter(task => task.groupId === group.id && (nameMatches || matches(task)))
      if (members.length || nameMatches) groupSections.push(taskSection(group, members, Boolean(query)))
    }
    byId('task-groups').replaceChildren(...groupSections)
    if (!groupSections.length) {
      byId('task-groups').append(node('p', 'empty entries', query ? 'No matching to-dos.' : 'No to-dos yet.'))
    }
    const visibleOpen = tasks.filter(task => task.completedAt === null &&
      (matches(task) || groups.some(group => group.id === task.groupId && group.name.toLowerCase().includes(query))))
    byId('task-count').textContent = visibleOpen.length ? String(visibleOpen.length) : ''
    const notes = entries.filter(entry => entry.kind !== 'task' && matches(entry))
    fill(byId('notes'), notes, query ? 'No matching notes or links.' : 'Saved notes and links appear here.')
  }

  function updateCapture(): void {
    const placeholders: Record<string, string> = {
      auto: 'Add a task or paste a link…',
      task: 'What do you need to do?',
      note: 'Write or paste a quick note…',
      link: 'Paste a link…'
    }
    capture.placeholder = placeholders[captureKind.value]
    captureGroup.hidden = activeTab !== 'tasks'
    captureGroup.disabled = captureKind.value === 'note' || captureKind.value === 'link'
  }

  function selectTab(tab: Tab, focus = false): void {
    if (activeTab !== tab) {
      activeTab = tab
      captureKind.value = tab === 'notes' ? 'note' : 'auto'
    }
    for (const name of ['tasks', 'notes']) {
      const control = byId('tab-' + name)
      control.setAttribute('aria-selected', String(name === tab))
      control.tabIndex = name === tab ? 0 : -1
      byId('panel-' + name).hidden = name !== tab
    }
    updateCapture()
    if (focus) byId('tab-' + tab).focus()
  }

  byId('tab-tasks').addEventListener('click', () => selectTab('tasks'))
  byId('tab-notes').addEventListener('click', () => selectTab('notes'))
  byId('entry-tabs').addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Home') selectTab('tasks', true)
    else if (event.key === 'End') selectTab('notes', true)
    else selectTab(activeTab === 'tasks' ? 'notes' : 'tasks', true)
  })
  captureGroup.addEventListener('change', () => {
    if (captureGroup.value === createGroupOption) {
      captureGroup.value = selectedGroup
      createGroup()
    } else {
      selectedGroup = captureGroup.value
      capture.focus()
    }
  })

  let capturing = false
  captureForm.addEventListener('submit', async event => {
    event.preventDefault()
    if (capturing || !capture.value.trim()) return
    capturing = true
    const value = capture.value
    const kind = captureKind.value === 'auto' ? undefined : captureKind.value as Kind
    try {
      const entry = await api.capture(value, kind, activeTab === 'tasks' ? selectedGroup || null : null)
      if (capture.value === value) capture.value = ''
      selectTab(entry.kind === 'task' ? 'tasks' : 'notes')
      captureKind.value = activeTab === 'tasks' ? 'auto' : 'note'
      updateCapture()
      await refresh()
      showStatus({ task: 'To-do added', note: 'Note saved', link: 'Link saved' }[entry.kind])
    } catch (error) {
      displayError(error)
    } finally {
      capturing = false
      capture.focus()
    }
  })

  capture.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      captureForm.requestSubmit()
    }
  })
  captureKind.addEventListener('change', () => {
    updateCapture()
    capture.focus()
  })

  function toggleSearch(forceOpen = false): void {
    const bar = byId('search-bar')
    bar.hidden = forceOpen ? false : !bar.hidden
    if (bar.hidden) {
      search.value = ''
      render()
      capture.focus()
    } else {
      search.focus()
      search.select()
    }
  }

  let resizeDrag: { pointerId: number; x: number; y: number } | undefined
  for (const grip of document.querySelectorAll<HTMLElement>('[data-resize-edge]')) {
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || resizeDrag) return
      event.preventDefault()
      resizeDrag = { pointerId: event.pointerId, x: event.screenX, y: event.screenY }
      api.beginResize(grip.dataset.resizeEdge as ResizeEdge)
      grip.setPointerCapture(event.pointerId)
    })
  }

  function moveResize(event: PointerEvent): void {
    if (!resizeDrag || event.pointerId !== resizeDrag.pointerId) return
    api.dragResize(event.screenX - resizeDrag.x, event.screenY - resizeDrag.y)
  }

  function finishResize(): void {
    if (!resizeDrag) return
    resizeDrag = undefined
    api.finishResize()
  }

  window.addEventListener('pointermove', moveResize)
  window.addEventListener('pointerup', event => {
    if (event.pointerId !== resizeDrag?.pointerId) return
    moveResize(event)
    finishResize()
  })
  window.addEventListener('pointercancel', event => {
    if (event.pointerId === resizeDrag?.pointerId) finishResize()
  })
  window.addEventListener('blur', finishResize)

  search.addEventListener('input', render)
  byId('search-toggle').addEventListener('click', () => toggleSearch())
  byId('add-note').addEventListener('click', () => {
    captureKind.value = 'note'
    captureKind.dispatchEvent(new Event('change'))
  })
  byId('close-sheet').addEventListener('click', () => sheet.close())
  byId('settings').addEventListener('click', async () => {
    const content = showSheet('Settings')
    try {
      const settings = await api.settings()
      const toggle = node('input')
      toggle.type = 'checkbox'
      toggle.checked = settings.launchAtLogin
      const label = node('label')
      label.append(toggle, document.createTextNode(' Launch at Login'))
      toggle.addEventListener('change', async () => {
        toggle.disabled = true
        try {
          toggle.checked = (await api.setLaunchAtLogin(toggle.checked)).launchAtLogin
          byId('sheet-error').textContent = ''
        } catch (error) {
          toggle.checked = !toggle.checked
          displayError(error)
        } finally {
          toggle.disabled = false
        }
      })
      const shortcut = node('select', 'sheet-input')
      const unavailable = node('option', '', 'Choose a shortcut')
      unavailable.value = ''
      unavailable.disabled = true
      shortcut.append(unavailable)
      for (const option of settings.shortcutOptions) {
        const item = node('option', '', option.label)
        item.value = option.accelerator
        shortcut.append(item)
      }
      let lastShortcut = settings.shortcut ?? ''
      shortcut.value = lastShortcut
      shortcut.addEventListener('change', async () => {
        shortcut.disabled = true
        try {
          const updated = await api.setShortcut(shortcut.value)
          lastShortcut = updated.shortcut ?? ''
          byId('shortcut').textContent = updated.shortcutLabel + '  Open Quick Desk'
          byId('sheet-error').textContent = ''
        } catch (error) {
          shortcut.value = lastShortcut
          displayError(error)
        } finally {
          shortcut.disabled = false
        }
      })
      const shortcutLabel = node('label', 'field', 'Open Quick Desk from anywhere')
      shortcutLabel.append(shortcut)
      content.append(shortcutLabel, label)
      const actions = node('div', 'sheet-actions')
      actions.append(button('Quit Quick Desk', 'ghost danger', () => api.quit()))
      content.append(actions)
    } catch (error) {
      displayError(error)
    }
  })

  document.addEventListener('keydown', event => {
    if (!sheet.open && event.metaKey && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      toggleSearch(true)
    }
  })
  api.onEscape(() => {
    if (sheet.open) sheet.close()
    else if (!byId('search-bar').hidden) toggleSearch()
    else api.hide()
  })
  api.onOpen(id => {
    if (!id) {
      if (!sheet.open && byId('search-bar').hidden) capture.focus()
      return
    }
    void refresh().then(() => {
      const entry = entries.find(item => item.id === id)
      if (entry) {
        selectTab(entry.kind === 'task' ? 'tasks' : 'notes')
        edit(entry)
      }
    }).catch(displayError)
  })
  api.onChange(() => { void refresh().catch(displayError) })
  api.onNotificationError(() => { byId('notification-error').hidden = false })

  selectTab('tasks')
  void refresh().catch(displayError)
  void api.settings().then(settings => {
    byId('shortcut').textContent = settings.shortcutLabel ? settings.shortcutLabel + '  Open Quick Desk' : ''
  }).catch(displayError)
})()
