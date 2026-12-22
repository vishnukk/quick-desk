import { contextBridge, ipcRenderer } from 'electron'
import type { DeskApi } from './api'

const api: DeskApi = {
  list: () => ipcRenderer.invoke('desk:list'),
  listGroups: () => ipcRenderer.invoke('desk:groups'),
  createGroup: name => ipcRenderer.invoke('desk:createGroup', name),
  removeGroup: id => ipcRenderer.invoke('desk:removeGroup', id),
  capture: (body, kind, groupId) => ipcRenderer.invoke('desk:capture', body, kind, groupId),
  update: (id, patch) => ipcRenderer.invoke('desk:update', id, patch),
  remove: id => ipcRenderer.invoke('desk:remove', id),
  copy: id => ipcRenderer.invoke('desk:copy', id),
  openLink: id => ipcRenderer.invoke('desk:openLink', id),
  settings: () => ipcRenderer.invoke('desk:settings'),
  setLaunchAtLogin: value => ipcRenderer.invoke('desk:login', value),
  setShortcut: accelerator => ipcRenderer.invoke('desk:shortcut', accelerator),
  beginResize: edge => ipcRenderer.send('desk:beginResize', edge),
  dragResize: (dx, dy) => ipcRenderer.send('desk:dragResize', dx, dy),
  finishResize: () => ipcRenderer.send('desk:finishResize'),
  hide: () => ipcRenderer.send('desk:hide'),
  onEscape: handle => ipcRenderer.on('desk:escape', () => handle()),
  quit: () => ipcRenderer.invoke('desk:quit'),
  onOpen: handle => ipcRenderer.on('desk:open', (_event, id) => handle(id)),
  onChange: handle => ipcRenderer.on('desk:changed', () => handle()),
  onNotificationError: handle => ipcRenderer.on('desk:notificationError', () => handle())
}
contextBridge.exposeInMainWorld('desk', api)
