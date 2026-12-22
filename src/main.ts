import {
  app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage,
  Notification, powerMonitor, screen, shell, Tray
} from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DeskStore, webUrl } from './store'
import type { Entry, EntryPatch, Kind } from './store'
import { dragBounds, minimumSize, resizeEdges } from './panel-resize'
import type { ResizeEdge } from './panel-resize'

const standardSize = { width: 480, height: 700 }
const shortcuts = [
  { accelerator: 'Command+Shift+Space', label: '⇧⌘Space' },
  { accelerator: 'Command+Option+Space', label: '⌥⌘Space' },
  { accelerator: 'Control+Option+Space', label: '⌃⌥Space' }
] as const
let panel: BrowserWindow
let tray: Tray
let store: DeskStore
let interval: ReturnType<typeof setInterval>
let activeShortcut: typeof shortcuts[number] | undefined
let notificationError = false
let panelSize = standardSize
let activeDrag: {
  edge: ResizeEdge
  bounds: Electron.Rectangle
  workArea: Electron.Rectangle
} | undefined
const activeNotifications = new Map<string, Notification>()
const retryAfter = new Map<string, number>()

if (process.env.QUICK_DESK_DATA_DIR) {
  mkdirSync(process.env.QUICK_DESK_DATA_DIR, { recursive: true })
  app.setPath('userData', process.env.QUICK_DESK_DATA_DIR)
}

function resizePanel(): void {
  const anchor = tray.getBounds()
  const { workArea } = screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y })
  const width = Math.min(panelSize.width, workArea.width)
  const height = Math.min(panelSize.height, workArea.height)
  const x = Math.round(anchor.x + (anchor.width - width) / 2)
  panel.setBounds({
    x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - width)),
    y: workArea.y + Math.min(6, Math.max(0, workArea.height - height)),
    width,
    height
  })
}

function showPanel(id?: string): void {
  resizePanel()
  panel.show()
  panel.focus()
  const notify = () => {
    panel.webContents.send('desk:open', id)
    if (notificationError) panel.webContents.send('desk:notificationError')
  }
  if (panel.webContents.isLoadingMainFrame()) {
    panel.webContents.once('did-finish-load', notify)
  } else {
    notify()
  }
}

function togglePanel(): void {
  if (panel.isVisible()) panel.hide()
  else showPanel()
}

function closeNotification(id: string): void {
  activeNotifications.get(id)?.close()
  activeNotifications.delete(id)
  retryAfter.delete(id)
}

function showReminder(entry: Entry, reminderAt: number): void {
  if (!store.markNotified(entry.id, reminderAt)) return
  const notification = new Notification({
    title: 'Quick Desk',
    body: entry.body,
    actions: [{ type: 'button', text: 'Snooze 15 min' }]
  })
  activeNotifications.set(entry.id, notification)
  notification.once('click', () => showPanel(entry.id))
  notification.once('action', (_event, index) => {
    const task = store.list().find(item => item.id === entry.id)
    if (index !== 0 || !task || task.completedAt !== null || task.reminderAt !== reminderAt) return
    store.update(entry.id, { reminderAt: Date.now() + 15 * 60_000 })
    panel.webContents.send('desk:changed')
    closeNotification(entry.id)
  })
  notification.once('close', () => {
    if (activeNotifications.get(entry.id) === notification) activeNotifications.delete(entry.id)
  })
  notification.on('failed', () => {
    store.unmarkNotified(entry.id, reminderAt)
    retryAfter.set(entry.id, Date.now() + 60_000)
    activeNotifications.delete(entry.id)
    reportNotificationFailure()
  })
  notification.show()
  panel.webContents.send('desk:changed')
}

function reportNotificationFailure(): void {
  notificationError = true
  panel.webContents.send('desk:notificationError')
}

function checkReminders(): void {
  const now = Date.now()
  const due = store.due(now)
  if (due.length && !Notification.isSupported()) {
    reportNotificationFailure()
    return
  }

  for (const entry of due) {
    if (entry.reminderAt === null || (retryAfter.get(entry.id) ?? 0) > now) continue
    showReminder(entry, entry.reminderAt)
  }
}

function settings() {
  return {
    launchAtLogin: app.getLoginItemSettings().openAtLogin,
    shortcut: activeShortcut?.accelerator ?? null,
    shortcutLabel: activeShortcut?.label ?? null,
    shortcutOptions: shortcuts.map(({ accelerator, label }) => ({ accelerator, label }))
  }
}

function rememberSize(): void {
  const { width, height } = panel.getBounds()
  panelSize = { width, height }
  store.setPreference('panelSize', width + 'x' + height)
}

function registerHandlers(): void {
  ipcMain.on('desk:beginResize', (_event, edge: ResizeEdge) => {
    if (!resizeEdges.includes(edge) || !panel.isVisible()) return
    const bounds = panel.getBounds()
    activeDrag = { edge, bounds, workArea: screen.getDisplayMatching(bounds).workArea }
  })
  ipcMain.on('desk:dragResize', (_event, dx: number, dy: number) => {
    if (!activeDrag || !Number.isFinite(dx) || !Number.isFinite(dy)) return
    const { edge, bounds, workArea } = activeDrag
    panel.setBounds(dragBounds(bounds, workArea, edge, dx, dy))
  })
  ipcMain.on('desk:finishResize', () => {
    if (!activeDrag) return
    activeDrag = undefined
    rememberSize()
  })
  ipcMain.handle('desk:list', () => store.list())
  ipcMain.handle('desk:groups', () => store.listGroups())
  ipcMain.handle('desk:createGroup', (_event, name: string) => store.createGroup(name))
  ipcMain.handle('desk:removeGroup', (_event, id: string) => {
    for (const taskId of store.removeGroup(id)) closeNotification(taskId)
  })
  ipcMain.handle('desk:capture', (_event, body: string, kind?: Kind, groupId?: string | null) =>
    store.capture(body, kind, groupId))

  ipcMain.handle('desk:update', (_event, id: string, patch: EntryPatch) => {
    const entry = store.update(id, patch)
    if (patch.completed || patch.reminderAt !== undefined) closeNotification(id)
    return entry
  })
  ipcMain.handle('desk:remove', (_event, id: string) => {
    store.remove(id)
    closeNotification(id)
  })
  ipcMain.handle('desk:copy', (_event, id: string) => clipboard.writeText(store.get(id).body))
  ipcMain.handle('desk:openLink', (_event, id: string) => {
    const url = webUrl(store.get(id).body)
    if (!url) throw new Error('This link is invalid.')
    return shell.openExternal(url.href)
  })
  ipcMain.handle('desk:settings', settings)
  ipcMain.handle('desk:login', (_event, value: boolean) => {
    if (!app.isPackaged) throw new Error('Launch at Login is available in the packaged app.')
    app.setLoginItemSettings({ openAtLogin: value })
    const current = settings()
    if (current.launchAtLogin !== value) throw new Error('Check Login Items in System Settings.')
    return current
  })
  ipcMain.handle('desk:shortcut', (_event, accelerator: string) => {
    const choice = shortcuts.find(option => option.accelerator === accelerator)
    if (!choice) throw new Error('Choose a shortcut from the list.')
    if (activeShortcut === choice) return settings()
    if (!globalShortcut.register(choice.accelerator, togglePanel)) {
      throw new Error('That shortcut is in use. Choose another one.')
    }
    try {
      store.setPreference('shortcut', choice.accelerator)
    } catch (error) {
      globalShortcut.unregister(choice.accelerator)
      throw error
    }
    if (activeShortcut) globalShortcut.unregister(activeShortcut.accelerator)
    activeShortcut = choice
    return settings()
  })
  ipcMain.handle('desk:quit', () => { setImmediate(() => app.quit()) })
}

async function start(): Promise<void> {
  if (process.platform === 'darwin') {
    app.setActivationPolicy('accessory')
    app.dock?.hide()
  }
  store = new DeskStore(join(app.getPath('userData'), 'quick-desk.sqlite'))
  const savedSize = store.preference('panelSize')
  const dimensions = /^(\d{3,4})x(\d{3,4})$/.exec(savedSize ?? '')
  if (dimensions) {
    panelSize = {
      width: Math.max(minimumSize.width, Number(dimensions[1])),
      height: Math.max(minimumSize.height, Number(dimensions[2]))
    }
  } else if (savedSize === 'expanded') {
    panelSize = { width: 660, height: 860 }
  }
  registerHandlers()
  panel = new BrowserWindow({
    ...standardSize,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hiddenInMissionControl: true,
    alwaysOnTop: true,
    backgroundColor: '#f5f3ee',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })
  panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  panel.on('blur', () => panel.hide())
  panel.on('hide', () => {
    if (!activeDrag) return
    activeDrag = undefined
    rememberSize()
  })
  panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  panel.webContents.on('will-navigate', event => event.preventDefault())
  panel.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      panel.webContents.send('desk:escape')
      event.preventDefault()
    }
  })
  ipcMain.on('desk:hide', () => panel.hide())

  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'ui', 'trayTemplate.png'))
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('Quick Desk')
  tray.on('click', togglePanel)
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate([
    { label: 'Open Quick Desk', click: () => showPanel() },
    { label: 'Quit Quick Desk', click: () => app.quit() }
  ])))
  const shortcut = shortcuts.find(choice => choice.accelerator === store.preference('shortcut')) ?? shortcuts[0]
  if (globalShortcut.register(shortcut.accelerator, togglePanel)) activeShortcut = shortcut
  await panel.loadFile(join(app.getAppPath(), 'ui', 'index.html'))
  interval = setInterval(checkReminders, 1000)
  powerMonitor.on('resume', checkReminders)
  checkReminders()
  if (process.argv.includes('--open-panel') ||
      (app.isPackaged && !app.getLoginItemSettings().wasOpenedAtLogin)) showPanel()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => { if (panel && tray) showPanel() })
  app.on('activate', () => { if (panel && tray) showPanel() })
  app.on('window-all-closed', () => {})
  app.on('will-quit', () => {
    clearInterval(interval)
    globalShortcut.unregisterAll()
    for (const id of activeNotifications.keys()) closeNotification(id)
    store?.close()
  })
  app.whenReady().then(start).catch(error => {
    console.error(error)
    app.exit(1)
  })
}
