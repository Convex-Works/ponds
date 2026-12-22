# Chrome Web Store listing

What to enter in the Chrome Web Store developer dashboard, tab by tab. Keep it
true to the code: a new permission, a new network request or a change to what
Ponds keeps updates this file, `PRIVACY.md` and the dashboard together.

The bundle to upload is `ponds-<version>-chrome.zip`, attached to the Forgejo
release that the tag `v<version>` creates (`.forgejo/workflows/release.yaml`).

## Store listing

**Name** and **summary** come from the manifest (`wxt.config.ts`):

- Name: `Ponds`
- Summary: `Clip anything on the web into a private visual library you can search by meaning.`

**Description** (plain text, paste as is):

```text
Ponds is a private visual library for what you find on the web. Press a shortcut, click what you want to keep, and it's saved as an image in a folder on your computer. Later, find it again by what it shows or what it's about.

CLIP ANYTHING
• Press Ctrl+. (Control on a Mac too) on any page and point at an image, a paragraph or a whole section. ↑ widens the selection to what's around it. Drag to draw a box over anything else, such as a video.
• Add a note if you like, then press Enter. Ponds keeps a picture of what you chose, the page it came from, and the page's text for search.
• Right-click an image and choose Save Image to Ponds to keep the original at full size. Save Video to Ponds keeps a page's video file the same way.
• Turn on recording in Settings, and after picking an area press Record to clip up to a minute of it as a video.
• The toolbar button clips everything on screen, or opens your library.
• Drop image files onto the library, or put them in the folder yourself.

FIND IT AGAIN
• Search by words, or by meaning: "calm grey rooms" finds quiet interiors even when no clip says so.
• Open a clip to see the ones most like it, by look and by meaning, and keep going from one to the next.
• Search by meaning runs on your computer after a one-time download of up to 900 MB, and needs WebGPU. Without it, search by words still works.

YOUR LIBRARY IS A FOLDER
Your library is a folder you choose, like an Obsidian vault. Clips are ordinary image files you can open, rename, move and back up, and Ponds keeps its notes about them in a hidden .ponds folder, in an open, documented format. Removing Ponds never touches the folder: reinstall, choose the same folder, and your library comes back. A folder in iCloud Drive, Dropbox or another sync service works too.

PRIVATE BY DESIGN
• No account, no telemetry, no analytics. Ponds never uploads your clips, your notes or your searches.
• Ponds asks for no access to the sites you visit. It runs on a page only when you press the shortcut, click the toolbar button or use the right-click menu, and only in that tab.
• Ponds goes online for three things: the one-time model download, an image or video you ask it to save, and, if you turn on X bookmarks, the pictures (and, if you choose, videos) in your bookmarked posts.

X BOOKMARKS (OPTIONAL)
Turn it on in Settings to clip posts as you bookmark them on X, or to sync all your bookmarks at once (experimental). Ponds asks for access to x.com only when you turn it on, and never sends requests to X itself.

REQUIREMENTS
Chrome 124 or later on a computer, or another Chromium browser with folder access (the File System Access API). In Brave, turn it on at brave://flags/#file-system-access-api. Extensions can't run on browser pages, the Chrome Web Store or PDFs.

Ponds is open source under the MIT license.
```

**Category:** Lifestyle › Art & Design. Productivity › Tools also fits; Art &
Design is where people collecting visual references look.

**Language:** English (UK), the spelling Ponds uses.

**Graphic assets** (all in this folder):

| Field | File |
|---|---|
| Store icon, 128×128 | `store-icon-128.png` (the mark at 96×96 with 16 px clear, as the store asks) |
| Screenshots, 1280×800 | `screenshot-1-library.png` … `screenshot-5-folder.png`, in that order |
| Small promo tile, 440×280 | `promo-small-440x280.png` |
| Marquee promo tile, 1400×560 | `promo-marquee-1400x560.png` |
| Global promo video | none |

The screenshots show the real extension on a real library. Every artwork in
them is in the public domain (Wikimedia Commons, the Cleveland Museum of Art's
open access collection, NASA). The clipped article is a page made for the
screenshot, at `field-notes.example`, the domain the onboarding demo uses.

**Additional fields:**

- Official URL: ponds.convex.works, once the domain is verified in Search Console under the publisher account
- Homepage URL: https://ponds.convex.works
- Support URL: https://ponds.convex.works/contact
- Mature content: no

## Privacy practices

**Single purpose:**

```text
Ponds saves what the user picks on a web page into a private visual library, a folder on the user's computer, and lets them search that library by words or by meaning.
```

**Permission justifications:**

| Permission | Justification |
|---|---|
| `activeTab` | When the user presses the Ponds shortcut, clicks the toolbar button or chooses Save Image to Ponds, Ponds needs that one tab to show its selector and take a screenshot of what the user picked. No site access is requested at install. |
| `scripting` | Injects the selector, the note panel and the page-text reader into the tab the user acted on, only after that action. With the optional X bookmarks setting on, it registers two scripts on x.com, and unregisters them when the setting is turned off. |
| `storage` | Keeps the user's settings, such as crop padding and whether X bookmarks are on, and the progress of an X bookmarks sync. |
| `unlimitedStorage` | The search model (up to 900 MB, downloaded once), the search index, display copies of large images and clips waiting to be written to the library folder are kept in the browser so search works offline. Together they exceed the default quota. |
| `offscreen` | Search by meaning runs its model with WebGPU and WebAssembly in an offscreen document, since the service worker can't. The same document writes clips to the user's library folder. |
| `favicon` | Shows each clip's site icon from Chrome's own favicon cache, so the library never fetches anything from the source site. |
| `contextMenus` | Adds "Save Image to Ponds" to the right-click menu on images, and "Save Video to Ponds" on videos. |
| `alarms` | Rescans the library folder every five minutes, so images the user adds, renames or moves in Finder or Explorer appear in the library, and retries clips waiting to be written. |
| `tabCapture` (optional) | Requested only when the user turns on recording in Settings, never at install. After the user picks an area of a page and presses Record, Ponds records that area of that one tab, for at most a minute, and saves it to their library folder. Chrome shows the tab as shared while it records. |
| Host permissions (optional: `https://x.com/*`, `https://pbs.twimg.com/*`) | Requested only when the user turns on X bookmarks in Settings, never at install. x.com: to notice when the user bookmarks a post, and to read the bookmarks page during a sync the user starts. pbs.twimg.com: to save the pictures in those posts at full size. |

**Remote code:** No, I am not using remote code. (ONNX Runtime's JavaScript and
WebAssembly ship inside the package. The model weights downloaded from Hugging
Face are data, not code.)

**Data usage.** Ponds stores everything on the user's computer and transmits
none of it, but the store asks for data an extension handles, not only data it
sends. Tick:

- **Website content:** screenshots, recordings, images, videos and text of what the user clips.
- **Web history:** the address and title of each page the user clips.
- **User activity:** with X bookmarks on, Ponds watches X's own responses in
  the x.com tab to notice when the user bookmarks a post.

Leave the others unticked. Then tick all three certifications: the data isn't
sold or transferred to third parties, isn't used for anything unrelated to the
single purpose, and isn't used to determine creditworthiness or for lending.

**Privacy policy URL:** https://ponds.convex.works/privacy, where `PRIVACY.md` is published.

## Distribution

- Payments: free
- Visibility: unlisted for the alpha, public once it's ready for strangers
- Regions: all regions

## Test instructions

```text
No account or login is needed.

1. After install, onboarding opens. Click "Choose a folder" and pick any empty folder. Search downloads its model in the background (up to 900 MB, needs WebGPU).
2. Open any web page, for example https://en.wikipedia.org/wiki/The_Great_Wave_off_Kanagawa. Press Ctrl+. (Control+. on macOS), point at the picture, click it, type a note and press Enter.
3. Click the Ponds toolbar button and choose "Open library". The clip is there, and as an image file in the folder's Clips subfolder.
4. Type a few words in the library's search box, such as "ocean wave". Results appear once the model has loaded.
5. Optional: right-click an image on any page and choose "Save Image to Ponds".

X bookmarks (Settings) needs an X account and is optional; nothing else depends on it.
```
