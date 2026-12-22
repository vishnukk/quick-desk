import type { Entry, EntryPatch, Kind, TaskGroup } from './store'
import type { ResizeEdge } from './panel-resize'

export interface Settings {
  launchAtLogin: boolean
  shortcut: string | null
  shortcutLabel: string | null
  shortcutOptions: { accelerator: string; label: string }[]
}

export interface DeskApi {
  list(): Promise<Entry[]>
  listGroups(): Promise<TaskGroup[]>
  createGroup(name: string): Promise<TaskGroup>
  removeGroup(id: string): Promise<void>
  capture(body: string, kind?: Kind, groupId?: string | null): Promise<Entry>
  update(id: string, patch: EntryPatch): Promise<Entry>
  remove(id: string): Promise<void>
  copy(id: string): Promise<void>
  openLink(id: string): Promise<void>
  settings(): Promise<Settings>
  setLaunchAtLogin(value: boolean): Promise<Settings>
  setShortcut(accelerator: string): Promise<Settings>
  beginResize(edge: ResizeEdge): void
  dragResize(dx: number, dy: number): void
  finishResize(): void
  hide(): void
  onEscape(handle: () => void): void
  quit(): Promise<void>
  onOpen(handle: (id?: string) => void): void
  onChange(handle: () => void): void
  onNotificationError(handle: () => void): void
}
