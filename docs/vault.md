# The Ponds vault

Ponds keeps your library in a folder you choose: the **vault**. The folder is
the library. Images are ordinary files you can open, rename, move and add in
Finder or Explorer; everything Ponds knows about a clip sits next to them in
an open, documented format. The browser only keeps caches that Ponds can
rebuild from the folder at any time.

This is the same posture as an Obsidian vault:

- **Choosing a vault is required.** Ponds needs the File System Access API
  (desktop Chrome, Edge and other Chromium browsers; Brave behind a flag).
  Browsers without it are not supported.
- **The folder is the source of truth.** Uninstalling Ponds never touches it.
  Reinstalling means choosing the same folder; the cache is rebuilt and the
  search index re-computed, with a quiet progress line in the library.
- **Changes made outside Ponds are first-class.** Images dropped into the
  folder become clips. Renames, moves and edits are picked up.
- **Deleting from Ponds moves files to `.ponds/trash/`**, kept for 30 days.
- **No built-in versioning.** Use your sync service or Time Machine.

## Layout

```
<vault>/
  Clips/2026-11-03 Pricing – Linear.webp   ← captures and drops land here
  moodboard/anything.jpg                   ← any image anywhere is a clip
  .ponds/
    vault.json                             ← marks the folder as a vault
    clips/<id>/
      clip.json                            ← the clip record (below)
      viewport.webp                        ← full screenshot behind a crop
      page.md                              ← page text at capture time
    trash/<deletedAtMs>-<id>/
      <image file name>
      clip/…                               ← the clip folder as it was
```

- Images are found recursively. Names starting with `.` (files and folders)
  are skipped, so `.ponds/`, `.git/`, `.obsidian/` and `.DS_Store` never become
  clips. iCloud placeholders (`.Name.jpg.icloud`) count as the file `Name.jpg`
  being present but not downloaded.
- Supported images: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO (by extension).
- `<id>` is a UUIDv7.

## `vault.json`

```json
{ "format": "ponds.vault", "version": 1, "created": "2026-11-03T10:00:00.000Z" }
```

## `clip.json`, format `ponds.clip` version 1

```json
{
  "format": "ponds.clip",
  "version": 1,
  "id": "0193f2a0-…",
  "kind": "element",
  "created": "2026-11-03T10:00:00.000Z",
  "updated": "2026-11-03T10:05:00.000Z",
  "image": { "path": "Clips/2026-11-03 Pricing – Linear.webp", "sha256": "9f2c…", "size": 183204, "width": 1240, "height": 820 },
  "note": "Nice pricing toggle",
  "source": { "url": "https://linear.app/pricing", "title": "Pricing – Linear", "domain": "linear.app" },
  "imageUrl": "https://…/hero.jpg",
  "context": { "kind": "button", "label": "…", "text": "…", "alt": "…", "headings": ["…"] },
  "anchor": { "selector": "…", "text": "…", "box": {}, "scroll": {}, "viewport": {}, "dpr": 2 },
  "capture": {
    "viewport": { "width": 2880, "height": 1640, "dpr": 2 },
    "crop": { "x": 100, "y": 200, "width": 1240, "height": 820 },
    "selection": { "x": 148, "y": 248, "width": 1144, "height": 724 }
  }
}
```

| Field | Required | Meaning |
|---|---|---|
| `format`, `version` | yes | `"ponds.clip"`, `1`. |
| `id` | yes | UUIDv7; also the clip folder's name. |
| `kind` | yes | `element` (picked on a page), `region` (dragged box), `page` (whole visible page), `image` (saved with "Save Image to Ponds"), `file` (any other image in the vault). |
| `created`, `updated` | yes | ISO 8601 UTC. `updated` changes with any edit to the record. |
| `image.path` | yes | Vault-relative, `/`-separated path of the image file. |
| `image.sha256` | yes | Lowercase hex SHA-256 of the image file's bytes. |
| `image.size`, `image.width`, `image.height` | yes | Bytes and pixel size of the image file. |
| `note` | yes | The user's note, may be empty. |
| `source` | no | Page the clip came from: `url`, `title`, `domain`, optional `favicon`, `description`, `author`, `published`, `site`. Absent for `file`. |
| `imageUrl` | no | `image` only: the original image's URL. |
| `context` | no | `element`/`region`: what was picked (label, visible text, alt text, nearest headings). |
| `anchor` | no | `element`: enough to find the element on the page again. |
| `capture` | no | `element`/`region`: the image file is `crop`, cut from `viewport.webp` (`viewport` size, image pixels; `dpr` = image pixels per CSS pixel). `selection` is the picked area without padding, or `null`. |

The title of a clip is `source.title`, or, for `file` clips, the image's file
name without its extension (so renaming the file renames the clip).

Rules for anyone reading or writing these files, Ponds included:

- **Keep fields you don't know.** Ponds rewrites a record by reading it,
  changing what it owns and writing everything else back untouched.
- **A record Ponds can't parse is left alone**, never overwritten. While any
  record is unreadable, Ponds doesn't create records for unmatched images, so
  fixing the file by hand restores the clip instead of duplicating it. A
  record whose `id` isn't its folder's name counts as unreadable (a copied
  folder is not a second clip), and so does a `clip.json` iCloud hasn't
  downloaded yet.
- **An empty `clip.json` is no record.** Creating a file makes it empty
  before anything is written, so that is what a failed first write leaves
  behind; it doesn't block new clips.
- Files are written whole (`createWritable` commits on close). `clip.json` is
  written last, so a record never points at a missing viewport or page text.

### Future additions (not in version 1)

Comments will be one file each, `clips/<id>/comments/<uuidv7>.json`, so two
devices commenting through a sync service never conflict. New per-clip data
goes in new files or folders inside the clip's folder; existing files keep
their meaning.

## How a record finds its image

The record points at the image (`image.path` + `image.sha256`); the image
never points back and is never modified. Each scan pairs records and files:

1. Same path and same hash: unchanged.
2. Same hash, different path: the file was **renamed or moved**; the record's
   path is updated. When several files share a hash, the pairing is by sorted
   path, and extra copies become new clips.
3. Same path, different hash: the file was **edited**; hash and size are
   updated and the clip is indexed again. The note stays.
4. A file no record claims: a **new clip** (`kind: "file"`).
5. A record whose file is gone: the clip is **hidden**. The record is kept, so
   the clip comes back if the file reappears (e.g. a sync service restores it).

Deleting a clip in Ponds moves both its image and its folder to the trash.

Hashing every image of a large folder takes minutes, so a scan doesn't wait
for it to show what it knows:

- A file's hash is known without reading it when the browser's `files` cache
  has it at the same size and modified time, or, the first time Ponds sees
  the file (a folder just chosen, or after a reinstall), when the record at
  its path gives the same byte size: Ponds then trusts the record's hash. An
  image edited to exactly the same size while Ponds wasn't watching is
  missed until it changes again.
- Everything those hashes settle is shown at once. The other files are
  hashed in path order, and the library fills in as they are. Until then a
  record whose file isn't settled yet keeps showing as it was.
- The rules above decide the same way however the hashes arrive: an edit
  or a hidden clip waits until every file is hashed, since a file not read
  yet may hold the record's bytes.

## What the browser keeps (IndexedDB `ponds-cache`)

All of it can be deleted; Ponds rebuilds it from the vault.

- `meta`: the vault's directory handle and status.
- `clips`: a mirror of every live clip, with its page text, for listing and search.
- `files`: path → size, modified time, SHA-256 and pixel size, so unchanged
  files aren't hashed again (like git's index).
- `thumbs`: display copies (WebP, ≤ 2048 px) of large or unusual images, by hash.
- `vectors`: search vectors per clip with the fingerprint they were computed
  from (model, image hash, text prompt). A clip is waiting to be indexed when
  its fingerprint differs.
- `outbox`: new clips not yet written to the vault. Captures go here first so
  saving is instant even when folder access has to be renewed; they are
  written as soon as Ponds can reach the folder.

## Watching for changes

The offscreen document scans the vault when it starts, when the library opens,
when a `FileSystemObserver` reports a change (a hint only; the scan decides),
and every few minutes. A scan only re-hashes files whose size or modified time
changed, so it is cheap when nothing did. Only hashing shows progress in the
library ("Reading 120 of 5,000 images"); a scan with nothing to hash is
silent.
