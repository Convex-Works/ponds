<img src="assets/icon.svg" width="64" height="64" alt="">

# ponds

Created in [T3 Code](https://t3.codes).

## Library backups

During onboarding, choose a backup folder or continue from an existing Ponds backup.
The recommended location is a visible **Ponds** folder inside Documents. The folder
picker starts in Documents on Windows, macOS, and Linux; create the Ponds subfolder
there or choose a location you already use. Chrome requires an explicit selection,
so Ponds does not create a hidden `~/.ponds` directory. A folder in iCloud Drive,
Dropbox, or another sync service also works, subject to that provider's availability.

Folder backups require the File System Access API. When the API is missing,
onboarding and Settings show instructions tailored to the detected browser. Browser
identity is checked using Brave’s identification API, Client Hints, then the user
agent as a fallback. Unknown browsers get generic instructions; the actual API
check always decides whether setup is available.

Brave disables folder access by default:
open `brave://flags/#file-system-access-api`, set **File System Access API** to
**Enabled**, and relaunch Brave. Then reopen Ponds Settings to choose a folder.
Ponds cannot enable this feature itself. Other browsers without this API cannot
use automatic folder backups.

Settings → Backup folder lets you change folders, restore a retained version,
back up immediately, renew permission, or stop backups. When restoring, Ponds shows
the backup date and clip count before you continue. It merges by stable clip ID,
keeps newer local edits, and leaves unrelated local clips in place. Restoring an
older version therefore does not roll back newer edits already in this browser.

After setup, changed libraries are backed up about once a minute while Chrome is
running and write access is available. Backups run in the extension's offscreen
document, independent of library tabs. Missed work is picked up after restarting
Chrome. If permission is lost or the folder is unavailable, clips still save in the
browser and the library shows a notice linking to recovery controls in Settings.
Check the last successful backup before uninstalling. After reinstalling, choose
the same folder again to restore and resume backups.

The folder contains:

- `ponds-backup.json`: the latest versioned index, including clips, notes, source
  information, timestamps, and deletion records.
- `ponds-images/`: original and display image files, named by their SHA-256 hashes.
- `ponds-history/`: the four preceding indexes. The latest index plus these four
  versions retain the images they reference.

Images are written first, then the latest index is committed on closing its write
stream. Cleanup runs after that commit and only removes Ponds-owned files. Restore
verifies all image hashes before merging clips in a single database transaction.
The model and search vectors are omitted; search vectors are rebuilt after restore.
Copy the **entire folder** when moving a backup. Backups are unencrypted.

A backup folder is for one active installation. It is not live synchronization
between browsers or computers; Ponds detects a folder taken over by another
installation and pauses writes. Cloud sync can still introduce file conflicts, so
avoid having two active installations write to the same folder.

## Development

```sh
pnpm install
pnpm check
pnpm test
pnpm build
```

Load `.output/chrome-mv3` as an unpacked extension in Chrome. Folder chooser and
permission dialogs require a manual browser smoke test: connect a new folder,
save a clip with the library tab closed, check the backup, stop and restart Chrome,
then restore into a separate browser profile. Also revoke folder access and verify
that Settings can renew it. Automated tests exercise filesystem failures,
permission states, persistence, retention, integrity checks, and database migration
using filesystem and IndexedDB test doubles.
