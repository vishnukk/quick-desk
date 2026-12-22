# Quick Desk

Quick Desk is a macOS menu bar app for to-dos, quick notes, links, and reminders. Click the circled checkmark in the menu bar or press **Shift–Command–Space** to open the panel. You can change the shortcut in Settings.

- Type a to-do and press Return. Paste an HTTP or HTTPS URL to save a link. Choose **Note** for a short snippet, or press Shift–Return to enter multiple lines.
- Use **To-dos** and **Notes & Links** in the left sidebar to switch lists.
- Use the **Group** dropdown beside **Auto** to choose or create a group. Existing to-dos can be moved from their edit dialog. Completed to-dos stay under their group heading, and existing items start ungrouped.
- Use **Delete** on a row to remove a to-do, note, or link. **Delete group** confirms before removing the group and all its open and completed to-dos.
- Click a to-do title to edit it or add running notes. Click its checkbox to complete it. Use **Add note** or **Undo** immediately, or add a completion note later from **Completed**.
- Click a task’s bell to set or clear a reminder. Completing or deleting the task cancels its reminder. Reminders run while Quick Desk is in the menu bar, even with the panel closed. If you quit, overdue reminders are checked the next time you launch the app.
- Pin or copy notes and links. Press **Command–F** to search entries, including completed tasks and their notes.
- Drag a side edge for width, the bottom edge for height, or either bottom corner for both. Quick Desk remembers the size.

## Build and run on another Mac

You need a Mac that can run the bundled Electron version, Node.js 24 with npm, and internet access for the first dependency install and Electron download. The packaged app declares macOS 13 as its minimum system version. Use a native ARM64 installation of Node on Apple Silicon or an x64 installation on an Intel Mac.

1. Copy this source folder to the other Mac. Include `src/`, `ui/`, `test/`, `package.json`, `package-lock.json`, and `tsconfig.json`. You can omit `node_modules/`, `dist/`, and `release/` because the build recreates them. Keep `LICENSE` with the source.
2. In Terminal, change into the copied folder and check the Node installation. Replace the example path with your copy’s location.

   ```sh
   cd "/path/to/quick-desk"
   node --version
   npm --version
   node -p 'process.arch'
   ```
3. Install the locked dependencies, build the TypeScript files, and run the tests.

   ```sh
   npm ci
   npm run build
   npm test
   ```
4. Run the development app. This command opens the panel immediately. After you hide it, reopen it from the menu bar.

   ```sh
   npm start -- --open-panel
   ```

   Use **Quit Quick Desk** in Settings or press **Control–C** in the Terminal session to stop it.

### Package a standalone Mac app

1. From the source folder, run the packaging script. It builds for the architecture of the Node process used to run it. Use `--overwrite` when rebuilding an existing release folder.

   ```sh
   npm run package:mac -- --overwrite
   ```
2. Locate and ad-hoc sign the local bundle, then verify and open it. This creates a standalone app that runs without a separate Node installation.

   ```sh
   quick_desk_arch="$(node -p 'process.arch')"
   quick_desk_app="$PWD/release/Quick Desk-darwin-$quick_desk_arch/Quick Desk.app"
   /usr/bin/codesign --force --deep --sign - "$quick_desk_app"
   /usr/bin/codesign --verify --deep --strict "$quick_desk_app"
   /usr/bin/open "$quick_desk_app"
   ```
3. For daily use, quit any running copy and move **Quick Desk.app** into **Applications**. Enable notifications in System Settings if you want reminder banners. The packaged app also has a **Launch at Login** setting. Its availability depends on macOS login item permissions and the app’s signing identity.

The commands produce a local, ad-hoc-signed build. Distribution to other people typically uses Developer ID signing and Apple notarization. macOS is the supported desktop platform. The source has no packaged Windows or Linux target.

## Take your data to another Mac

Copying the source gives you a fresh app. To move your existing tasks, notes, links, and preferences too, quit Quick Desk on both Macs and copy `quick-desk.sqlite` from the old Mac’s `~/Library/Application Support/Quick Desk/` to the same location on the new Mac. Back up the destination database first if there is one. Development runs use `~/Library/Application Support/quick-desk/` with the lowercase package name and hyphen.

To keep a test run separate from your normal entries, point it at a separate directory.

```sh
QUICK_DESK_DATA_DIR="$PWD/.local-data" npm start -- --open-panel
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the process layout, database, and reminder lifecycle.

## License

MIT. Copyright © 2026 Vishnu Kuttan. See [LICENSE](LICENSE).
