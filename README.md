<img src="assets/icon.svg" width="64" height="64" alt="">

# Ponds

Ponds is a Chrome extension that clips anything on the web into a private
visual library. You can search the library by words or by meaning, on your
own computer.

## Install

You need desktop Chrome 124 or later, or another Chromium browser with the
File System Access API. Search by meaning also needs WebGPU.

1. Run `pnpm install`, then `pnpm build`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose `.output/chrome-mv3`.
4. In onboarding, choose a folder for your library.

Onboarding downloads the search model once, up to 900 MB. Search by words
works while it downloads, and in browsers without WebGPU.

## Clip and search

- Press `Ctrl+.` (Control on macOS too), drag over an area and press Enter.
  Space switches between drawing an area and picking an element. In element
  mode, click to select, ↑ to widen and ↓ to narrow.
- Hover over an image or video in selection mode to save the file directly.
- Once recording is on in Settings, press Alt+Enter (⌥↵) to record the
  selection for up to a minute. Press it again to save, or Alt+Esc to discard.
- After saving, type a comment and press Enter, or press Esc to close.
- Click the toolbar button to clip the whole visible page.
- Right-click an image and choose **Save Image to Ponds** to keep the
  original at full size, or a video and choose **Save Video to Ponds**.
- Drop images or videos (MP4, WebM, MOV, up to 100 MB) onto the library, or
  put them in your library folder.

Search by words or by meaning. Open a clip to see similar ones, and keep
going from one to the next. Extensions can't run on browser pages, extension
stores or PDFs.

## Your library is a folder

Ponds keeps your library in the folder you choose, like an Obsidian vault.
Images and videos are ordinary files that you can open, rename, move and add
yourself.
Ponds keeps its notes about them in a hidden `.ponds` folder, in an open
format: see [docs/vault.md](docs/vault.md).

- Removing Ponds never touches the folder. After you reinstall, choose the
  same folder. Ponds reads the library back in and rebuilds the search index.
- A **Ponds** folder in Documents works well, and the picker starts there.
- A folder in iCloud Drive, Dropbox or another sync service also works. Use
  one browser at a time per folder.
- Chrome may ask for folder access again after it restarts. Ponds keeps new
  clips in the browser until you allow access from the library or Settings.

Brave turns off the File System Access API by default. To turn it on, open
`brave://flags/#file-system-access-api`, set it to **Enabled** and relaunch.

## X bookmarks

Settings can clip posts as you bookmark them on X, or sync all your bookmarks
at once (experimental). Ponds asks for access to x.com when you turn either
on, and has no site access otherwise.

- A post bookmarked on another device, or in a tab opened before you turned
  this on, waits for a sync.
- A sync opens your bookmarks in a new tab and scrolls it. Keep that tab in
  front: X loads more of the list only while the tab is on screen.
- Each picture in a post becomes a clip, and a post with no pictures becomes
  a card with its text. A video or GIF becomes its still image, or, with
  **Save videos** on, the video itself when it is up to 100 MB.
- A sync skips what is already in your library, so you can run it again. A
  clip that you deleted comes back on the next sync.

## Privacy

Ponds has no account and sends no telemetry. It never uploads your clips,
notes or searches. [PRIVACY.md](PRIVACY.md) lists the few requests it makes.

## Development

```sh
pnpm install
pnpm check
pnpm test
pnpm build
```

Load `.output/chrome-mv3` as an unpacked extension. The tests cover the
folder logic with test doubles, but not the browser's folder dialogs. After
a change to folder access, run this smoke test by hand:

1. Choose a new folder.
2. Close the library tab, save a clip, and check that it appears in `Clips/`.
3. Drop images into the folder in Finder, and check that they appear.
4. Rename one of them, and check that its note stays.
5. Restart Chrome, and allow access again from the library notice.
6. Open the same folder in a separate browser profile.

[AGENTS.md](AGENTS.md) has the conventions and the rules for changes.

## Releasing

1. Set the version in `package.json` and commit.
2. Push the tag `v<version>`.
3. The release workflow checks, tests and builds. It attaches
   `ponds-<version>-chrome.zip` to a Forgejo release of the tag.
4. Upload that file to the Chrome Web Store.

[store/listing.md](store/listing.md) has the text for each dashboard field
and the store images.

## License

MIT.
