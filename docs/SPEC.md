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
   every site.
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

## What gets stored per item

- `id` (UUIDv7), `createdAt`, `updatedAt`, `deletedAt` (soft delete),
  `schemaVersion`
- **Full viewport screenshot** (`captureVisibleTab`, WebP) with the overlay
  hidden
- **Crop box** in screenshot pixels, with the padding setting applied. The
  library shows the crop and the user can zoom out to the full viewport.
- Note (optional)
- Page: URL, title, favicon, and the metadata Defuddle extracts (author,
  published, description, site, schema.org)
- Page content: the main content as Markdown, extracted with
  [Defuddle](https://github.com/kepano/defuddle) (MIT) from a clone of the
  document, after the screenshot, so it never slows the selector. Raw HTML is
  not stored.
- Element context: visible text, alt text, nearest headings, element kind/label
- **Anchor** (unused in alpha, kept for "reopen and highlight" and markers
  later): CSS selector, text quote, box, scroll position, viewport size, DPR
- Embedding vector(s) + `embeddingModel` id/version, for re-embedding when the
  model changes

Storage: IndexedDB in the extension's origin, `unlimitedStorage`.

## Embedding

- Model: EmbeddingGemma 2 (`onnx-community/embeddinggemma-2-ONNX`),
  Transformers.js ≥ 4.3.1, WebGPU.
- Runs in an offscreen document (or the library page while it's open), never
  in the page being captured.
- Two vectors per item:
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

Opens on install. Downloads the model (≥ 700 MB). During development it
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
- Item kind `image`: the original is kept untouched ("Open image" in the
  detail view) with a 2048px display copy when it is big; page metadata,
  alt text and figure caption go into search and embedding.

## Uploading images

Drop image files (one or many) anywhere on the library page:

- A full-page overlay says how many images will be added; non-image files
  are counted out.
- Each image appears in the grid as soon as it is stored (decoded only far
  enough to know its size), in the order dropped, and is queued for
  embedding like any clip.
- The original file is kept untouched ("Open original" in the detail view).
  Big, heavy (> 3 MB) or unusual-format images also get a WebP display copy
  no larger than 2048px, which the grid, the detail view and the model use.
- Accepted: PNG, JPEG, GIF, WebP, AVIF (and BMP/ICO). Others, such as HEIC,
  SVG or PDF, are listed in a short note that they weren't added.
- The title comes from the file name, unless the name was generated by a
  camera or tool (`IMG_2034`, `Screenshot … at 19.21.56`, hashes): then the
  model sees only the image. The file name stays searchable either way.
- Item kind `upload`: no page URL or domain; the grid caption says "Upload".

Images dragged straight from another web page arrive as links, not files,
and aren't supported yet.

## Library (full page)

- Masonry grid of crops, newest first. Search bar on top; results replace the
  grid, ranked by relevance.
- Alpha is **visual-first**: every item is shown as its image. Page content
  (Defuddle Markdown) is used only as search and embedding context, never
  shown as an article. A switch between visual and article views, and a
  classifier guessing whether a clip is visual or textual, come after alpha.
- Clicking an item opens a detail view (Pinterest-style): the crop large,
  with zoom-out to the full viewport, and quiet metadata (note, page title,
  domain, date, link to the source).
- Below it: similar items from the user's library, infinite scroll. Clicking
  one opens it in the same way, so the user can keep going from item to item.
- Clusters and "ponds" are not explicit in alpha. Browsing from item to
  similar item takes their place.

## Settings

- Crop padding around the selection
- Shortcut (link to `chrome://extensions/shortcuts`)

## Stack

- MV3 extension, built with WXT (or plain Vite)
- Svelte 5 + Tailwind for the library, popup, onboarding and settings
- Plain TypeScript + hand-written CSS in a shadow root for the injected
  selector: small and fast to inject, and Tailwind v4's `@property` rules
  don't register inside shadow roots
- Transformers.js on WebGPU in an offscreen document

## Out of scope for alpha

Markers on revisited pages, sync, teams, export, Firefox, telemetry, explicit
collections, video/audio.

## Success

Chrome Web Store installs and reviews. MIT licensed, open source.

## Open questions

- Can GitHub Releases downloads be fetched from the extension without extra
  host permissions (CORS)? Verify in a spike; if not, request an optional
  host permission during onboarding.
