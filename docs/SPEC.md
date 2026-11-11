# Ponds — alpha spec

Status: draft, 2026-11-01. Decisions below are settled unless listed under
[Open questions](#open-questions).

## What Ponds is

A personal research and inspiration library that lives in Chromium. Press a
shortcut on any page, pick an element (or drag a box), optionally add a note,
and it is saved with a screenshot. The library is one full page: a masonry
grid of everything saved, where opening an item shows similar items below it,
so the user explores their own collection by meaning.

Everything stays on the device. Embeddings are computed locally with
EmbeddingGemma 2 (multimodal) through Transformers.js on WebGPU.

"Lightweight" means focused: one job done well, nothing bloated. It does not
mean a small download.

Branding takes after Are.na: black and white, quiet type, thin rules, content
first.

## Principles

1. **Nothing runs on a page until the shortcut is pressed.** No content script
   that runs on every page. The selector is injected on demand with
   `activeTab` + `scripting`, so installing shows no warning about reading
   every site. The one opt-in exception is [X bookmarks](#x-bookmarks), which
   asks for x.com when it's turned on.
2. **The selector appears with no lag the user can notice.** The injected
   script is small vanilla TypeScript with no framework, and comes with its
   styles. Target: under 100 ms from key press to the first highlight.
3. **Saving never waits for the model.** An item is stored right away and
   embedded in the background.
4. **No telemetry.** Nothing leaves the device apart from the one-time model
   download.

## Capture

Two ways in, both granting `activeTab`:

- **`Ctrl+.`** (`MacCtrl+Period` on macOS, so it is the Control key there
  too) goes straight into selection mode.
- **The toolbar button** opens a popup (after Obsidian Web Clipper): every
  next move one click away.
  - **Select on page** → closes the popup, starts selection mode
  - **Clip page** → saves the whole page as one item (below)
  - The page's metadata as Ponds sees it (title, URL, author, published,
    description, site)
  - **Open library** → new tab

In selection mode (no click yet):

| Input | Effect |
| --- | --- |
| Move pointer | Highlights the most meaningful element under it (heuristics ported from visual-comments `core/target.ts`: magnet radius, ranking of controls/media/content/groups, skip layout wrappers) |
| ↑ / ↓, or Alt + wheel | Widens to the parent, or narrows back to the previous child |
| Wheel | Scrolls the page as usual |
| Click | Selects the highlighted element |
| Drag | Draws a rectangle, macOS-screenshot style (fallback for canvas, video, odd layouts). Click vs drag is told apart by distance moved; no mode switch |
| Esc | Leaves selection mode |

After the click, the note field has focus:

| Input | Effect |
| --- | --- |
| Type | Note, optional |
| Alt + ↑ / ↓ | Widens / narrows the selection (as in visual-comments) |
| Enter | Saves |
| Esc | Back to selecting |

The screenshot is taken **at save**: the overlay hides for one frame, then
`captureVisibleTab`. The page stays live (scrollable) while selecting.

Target flow: shortcut → click → (type) → Enter, in under 3 seconds.

**Clip page** stores the viewport screenshot (no crop box) plus the page's
content, with an optional note from the popup. Full-page screenshots are out of scope: they need scroll-and-stitch
or the `debugger` permission.

**Only what is visible can be selected.** Hover looks at the topmost
element under each probe point (`elementFromPoint`) and walks up from it, so
nothing covered by a lightbox, modal or backdrop can win. It looks
underneath only when the top element paints nothing (an invisible overlay
laid over an image), and stops at the first layer that paints. Large
images, videos, canvases and boxes painted with a background image are
selectable at any size (a lightbox photo is still the photo).

Pages Ponds can't run on (`chrome://`, Chrome Web Store, built-in PDF viewer)
show a short "can't capture here" message. Cross-origin iframes are treated as
one opaque box (rectangle capture still works).

## Where clips live: the vault

The library is a folder the user chooses (the **vault**), like an Obsidian
vault. Images are ordinary files in it; what Ponds knows about each clip is in
`.ponds/clips/<id>/clip.json`, an open, documented format. The browser keeps
only caches it can rebuild. Full format and rules: [vault.md](vault.md).

Per clip, Ponds keeps:

- The **image file**: the crop for picked elements and dragged areas (WebP),
  the viewport screenshot for whole pages, the untouched original for saved
  images and for any image file in the folder
- `id` (UUIDv7), kind, created/updated times, note (optional)
- For element and region clips, the **full viewport screenshot**
  (`viewport.webp`, `captureVisibleTab` with the overlay hidden) and the crop
  and selection boxes in its pixels, so the library can zoom out to it
- Page: URL, title, favicon, and the metadata Defuddle extracts (author,
  published, description, site)
- Page content (`page.md`): the main content as Markdown, extracted with
  [Defuddle](https://github.com/kepano/defuddle) (MIT) from a clone of the
  document, after the screenshot, so it never slows the selector. Raw HTML is
  not stored.
- Element context: visible text, alt text, nearest headings, element kind/label
- **Anchor** (unused in alpha, kept for "reopen and highlight" and markers
  later): CSS selector, text quote, box, scroll position, viewport size, DPR

Search vectors are not in the folder: they are a cache in IndexedDB, keyed by
a fingerprint of the model, the image's hash and the text that went in, and
recomputed whenever any of those change. Captures are saved to an IndexedDB
outbox first, so saving is instant even while folder access has to be renewed.

## Embedding

- Model: EmbeddingGemma 2 (`onnx-community/embeddinggemma-2-ONNX`),
  Transformers.js ≥ 4.3.1, WebGPU.
- Runs in an offscreen document (or the library page while it's open), never
  in the page being captured.
- Two vectors per clip:
  - **visual**: the crop image alone ("looks like this")
  - **meaning**: the crop image + note + page/element context ("is about
    the same thing"). For long pages only the title, description and
    opening of the Defuddle content go in; no chunking in alpha.
- The detail view's similar items draw on both.
- Search: text query → vector, combined with keyword matching (hybrid).
  Brute-force cosine over all vectors is fine at personal-library scale.
- No WebGPU: show a warning. No mode without embeddings in alpha.
- MV3 forbids remotely hosted code: ONNX Runtime's WASM/JS files are bundled
  with the extension. Only the model weights are downloaded.

## Onboarding

Opens on install. The first, required step is choosing the library folder
(the vault): a new folder, or one that already holds a Ponds library, which is
then read back in. Browsers without folder access (the File System Access
API) aren't supported; they get instructions for their browser and nothing
else. Capturing without a folder opens onboarding instead.

Onboarding also downloads the model (≥ 700 MB). During development it
loads from Hugging Face; moving it to this repo's GitHub Releases, pinned to
a release tag, is a release step. The model URL is one setting in code.
Downloading it happens while showing a short
interactive demo of capturing, on a page made for that purpose. Shows progress
and retries if interrupted.

## Save Image to Ponds (context menu)

Right-clicking any image offers **Save Image to Ponds** (`contextMenus`; the
click grants `activeTab`, so still no site permissions):

- The background fetches the **original image** at full size. This works
  when the image's host allows it (most CDNs) or it is on the tab's own site.
- At the same moment it screenshots the tab. If the original can't be
  fetched (private images, `blob:` URLs, SVG), the item becomes a normal
  element clip cropped from that screenshot.
- A small panel appears next to the image as soon as the save is certain
  (about 0.3 s): "Saved to Ponds", with a focused, optional note field.
  Enter saves the note, Esc closes, clicking elsewhere closes and keeps what
  was typed. Left untouched, it leaves after 6 seconds. Keys typed into it
  never reach the page's own shortcuts.
- Clip kind `image`: the original goes into the folder untouched ("Open
  image" in the detail view); the browser keeps a 2048px display copy when it
  is big. Page metadata, alt text and figure caption go into search and
  embedding.

## X bookmarks

Off by default. Turning on either feature below asks for access to `x.com`
and `pbs.twimg.com` (optional host permissions, so the install shows none). Only
then do two scripts run, on x.com only, registered at runtime and removed when
nothing needs them. `x-bridge` runs in the page to see what X's web app receives;
it never sends a request of its own. `x-watch` passes on what matters.

- **Clip posts when you bookmark them** (Settings): when X's app saves a
  bookmark, the post is clipped. Saving a bookmark only sends X the post's id, so
  `x-bridge` remembers the last 2,000 posts it saw. A post it hasn't seen, or one
  bookmarked on another device or in a tab opened before this was turned on, is
  left for a sync. A toast on X says what came of each bookmark.
- **Sync X bookmarks** (Settings, experimental): opens X's bookmarks in a new
  tab and scrolls to the end of the list every 3 seconds, so X loads each page
  itself. Bookmarks and saved posts are the same list on X. A toast in that tab
  shows progress. It ends when X says the list is over, and stops with an
  explanation on a rate limit, or after 60 seconds in front without a page. X
  loads nothing for a tab out of sight, so leaving the tab pauses the sync.

Each picture in a post becomes an `image` clip, fetched at full size. A post
with no pictures becomes a `page` clip whose image is a card with its text. A
video or GIF is saved as its still. The post's text is the clip's `page.md`.
Anything already in the library, by image URL or post URL, is skipped, so a sync
can be run again. A clip deleted from the library comes back on the next sync.

X's web app has no public contract, and its operation names and JSON change.
`src/x/timeline.ts` and `x-bridge` accept both of the formats seen so far.

## Adding image files

Any image in the vault folder is a clip (clip kind `file`). There are two ways
to add one:

- **Drop image files onto the library page.** A full-page overlay says how
  many images will be added; non-image files are counted out. Each appears in
  the grid at once, in the order dropped, and is copied into the folder's
  `Clips/` subfolder untouched.
- **Put them in the folder** with Finder or Explorer, in any subfolder. Ponds
  notices (a folder watcher where Chrome has one, a scan when the library
  opens and every few minutes) and adds them.

Either way:

- Renaming, moving or editing a file in the folder is picked up; the note
  stays with it. Deleting it hides the clip.
- Big, heavy (> 3 MB) or unusual-format images get a WebP display copy no
  larger than 2048px in the browser, which the grid, the detail view and the
  model use. "Open original" opens the file itself.
- Accepted: PNG, JPEG, GIF, WebP, AVIF (and BMP/ICO). Others, such as HEIC,
  SVG or PDF, are skipped (a dropped one is listed in a short note).
- The title is the file name, unless the name was generated by a camera or
  tool (`IMG_2034`, `Screenshot … at 19.21.56`, hashes): then the model sees
  only the image. The file's name and folders stay searchable either way.

Images dragged straight from another web page arrive as links, not files,
and aren't supported yet.

## Library (full page)

- Masonry grid of crops, newest first. Search bar on top; results replace the
  grid, ranked by relevance.
- Alpha is **visual-first**: every item is shown as its image. Page content
  (Defuddle Markdown) is used only as search and embedding context, never
  shown as an article. A switch between visual and article views, and a
  classifier guessing whether a clip is visual or textual, come after alpha.
- While the folder is read or clips are indexed (first open, a reinstall, a
  big drop), the header quietly shows progress instead of the clip count,
  with a 1px line along its bottom edge.
- Deleting a clip moves its image and record to the folder's
  `.ponds/trash/`, kept for 30 days.
- Clicking an item opens a detail view (Pinterest-style): the crop large,
  with zoom-out to the full viewport, and quiet metadata (note, page title,
  domain, date, link to the source).
- Below it: similar items from the user's library, infinite scroll. Clicking
  one opens it in the same way, so the user can keep going from item to item.
- Clusters and "ponds" are not explicit in alpha. Browsing from item to
  similar item takes their place.

## Settings

- Library folder: which folder, its state (allow access again when Chrome
  asks), clips waiting to be written, and choosing another folder
- Crop padding around the selection
- Shortcut (link to `chrome://extensions/shortcuts`)
- X bookmarks: clip posts when they're bookmarked; sync them all (experimental)

## Stack

- MV3 extension, built with WXT (or plain Vite)
- Svelte 5 + Tailwind for the library, popup, onboarding and settings
- Plain TypeScript + hand-written CSS in a shadow root for the injected
  selector: small and fast to inject, and Tailwind v4's `@property` rules
  don't register inside shadow roots
- Transformers.js on WebGPU in an offscreen document

## Out of scope for alpha

Markers on revisited pages, sync (beyond the user's own sync service syncing the folder), teams, Firefox, telemetry, explicit
collections, video/audio.

## Success

Chrome Web Store installs and reviews. MIT licensed, open source.

## Open questions

- Can GitHub Releases downloads be fetched from the extension without extra
  host permissions (CORS)? Verify in a spike; if not, request an optional
  host permission during onboarding.
