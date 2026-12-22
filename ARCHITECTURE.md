# Quick Desk architecture

Quick Desk runs as a single Electron app with a background main process and one lightweight Chromium window. The background process owns the menu bar icon, shortcut, reminders, and SQLite database. The panel is shown and hidden as needed.

| File | Responsibility |
| --- | --- |
| `src/main.ts` | Starts Electron, opens the SQLite database, anchors the window below the menu bar, registers shortcuts, routes app actions, and delivers desktop notifications. |
| `src/api.ts`, `src/preload.ts` | Define and expose the typed `window.desk` interface. The bridge forwards specific UI operations between the renderer and the main process. |
| `src/renderer.ts` | Handles capture, editing, completion, grouping, tab navigation, search, settings, and resize drag gestures. |
| `ui/index.html`, `ui/style.css` | Define the panel, including the task and capture controls, light and dark themes, and resize grips. |
| `src/store.ts` | Uses Node’s built-in `node:sqlite` module for storage, validation, and reminder state. Uses bound parameters for database writes. |
| `src/panel-resize.ts` | Calculates bounds for side, bottom, and corner drags, including minimum sizing and display limits. |
| `test/` | Tests size calculations, SQLite persistence, and reminder state transitions. |
| `ui/AppInfo.plist` | Configures the menu-bar-only bundle and requests alert-style notifications. |

## How actions flow

A typical action starts in the renderer. For example, pressing Return in the capture field calls `window.desk.capture()`. The preload bridge sends that request through Electron IPC. The main process persists the entry in SQLite and returns the result. The renderer refreshes the visible list. Window resizing uses the same bridge to send pointer movement to the main process. The main process computes bounds using the display’s work area and saves the size when the drag finishes.

The renderer loads bundled resources under a Content Security Policy. It runs with context isolation and sandboxing enabled. Node access, clipboard operations, and opening external links go through the bridge. The main process accepts only HTTP and HTTPS as external link schemes and delegates those URLs to the default browser.

## Storage

Quick Desk stores tasks, notes, links, reminders, and preferences in a local SQLite database under Electron’s `userData` directory. Both default paths are inside your user Library, outside `~/Documents`.

| How you run Quick Desk | Database path |
| --- | --- |
| Packaged Mac app | `~/Library/Application Support/Quick Desk/quick-desk.sqlite` |
| Development with `npm start` | `~/Library/Application Support/quick-desk/quick-desk.sqlite` |

Set `QUICK_DESK_DATA_DIR` to use a different directory. Quick Desk stores the same `quick-desk.sqlite` file there. To back up your data or move it to another Mac, quit Quick Desk before copying the file. For a transfer, quit the destination copy as well and back up any existing database before replacing it.

| Table | Contents |
| --- | --- |
| `entries` | A UUID, kind (`task`, `note`, or `link`), text, task details, pin state, and creation time. Tasks also have optional group membership and completion and reminder state. |
| `task_groups` | A UUID and a unique group name. |
| `preferences` | Key-value settings for the global shortcut and the panel size. |

Existing databases gain a nullable group ID, so earlier to-dos appear as ungrouped. After user confirmation, deleting a group cascades to all its tasks in a SQLite transaction. The main process then dismisses any active notifications for those tasks.

Times are stored as Unix epoch milliseconds and formatted in the Mac’s local time zone. Task notes and completion notes are separate fields. Search matches the text and notes in the entries already loaded in the app. Completing a task sets its completion timestamp and clears its active reminder. Reopening retains the completion note and lets you set a fresh reminder.

## Reminder lifecycle

1. The user chooses a future date and time from the bell menu. The app stores it on the open task.
2. The main process checks for due reminders once per second, at launch, and on system resume. It marks a due reminder before asking Electron to show a notification, which prevents routine duplicate delivery.
3. A notification click opens the corresponding task. **Snooze 15 min** schedules a new delivery when macOS exposes the action. A failed notification request clears the delivery marker and is retried after a short delay.
4. Rescheduling or clearing a reminder, completing its task, or deleting the task removes any obsolete notification held by the app. Overdue reminders are checked at the next launch if the app was quit when they became due.

The application's reminder scheduler runs in the Electron main process. macOS notification permissions and Focus settings control what is displayed.

## Build output

TypeScript compiles the entry points and tests to `dist/`. The renderer consumes the compiled script along with the local HTML and CSS. Electron Packager bundles the runtime and resources into `release/Quick Desk-darwin-<arch>/Quick Desk.app`. The macOS bundle identifier is `com.quickdesk.desktop`. The application uses the same database location across packaged versions with the same name.

Copyright © 2026 Vishnu Kuttan. [MIT license](LICENSE).
