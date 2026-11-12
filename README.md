<img src="assets/icon.svg" width="64" height="64" alt="">

# ponds

Created in [T3 Code](https://t3.codes).

## Your library is a folder

Ponds keeps your library in a folder you choose during onboarding, like an
Obsidian vault. Images are ordinary files you can open, rename, move and add
yourself; Ponds keeps its notes about them in a hidden `.ponds` folder inside
it, in an open format described in [docs/vault.md](docs/vault.md). Removing
Ponds never touches the folder. After reinstalling, choose the same folder:
the library is read back in and the search index rebuilt (the header shows
progress).

A visible **Ponds** folder in Documents works well; the picker starts there.
A folder in iCloud Drive, Dropbox or another sync service also works. Use one
browser per folder at a time.

Ponds needs the File System Access API (desktop Chrome, Edge and other
Chromium browsers). Brave turns it off by default: open
`brave://flags/#file-system-access-api`, set **File System Access API** to
**Enabled**, and relaunch. Browsers without it aren't supported; onboarding
shows instructions for the detected browser.

Chrome may ask for folder access again after it restarts. Clips you save in
the meantime are kept in the browser and written to the folder as soon as
you allow access from the notice in the library or from Settings.

## X bookmarks

Settings can clip posts as you bookmark them on X, or sync all your bookmarks
(experimental). Either asks for access to x.com when you turn it on; Ponds has
no site access otherwise. See [docs/SPEC.md](docs/SPEC.md#x-bookmarks).

## Development

```sh
pnpm install
pnpm check
pnpm test
pnpm build
```

Load `.output/chrome-mv3` as an unpacked extension in Chrome. Folder chooser and
permission dialogs need a manual smoke test: choose a new folder, save a clip
with the library tab closed and check it appears in `Clips/`, drop images into
the folder in Finder and see them appear, rename one and check its note stays,
restart Chrome and renew access from the library notice, then open the same
folder in a separate browser profile. Automated tests cover reconciling,
scanning, writing and trashing with file-system and IndexedDB test doubles.

## Releasing

Set the version in `package.json`, commit, then push a tag `v<version>`. The
release workflow checks, tests and builds, and attaches
`ponds-<version>-chrome.zip` to a Forgejo release of that tag: upload that file
to the Chrome Web Store. What goes in each dashboard field, and the store
images, are in [store/](store/listing.md); the privacy policy is
[PRIVACY.md](PRIVACY.md).
