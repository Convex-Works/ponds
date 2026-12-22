# The Ponds vault

Ponds keeps your library in a folder you choose: the **vault**. The folder is
the library. Images and videos are ordinary files you can open, rename, move
and add in Finder or Explorer; everything Ponds knows about a clip sits next
to them in an open, documented format. The browser keeps only caches that
Ponds can rebuild from the folder, and new clips on their way to it. "Vault"
is the format's word; people using Ponds see it as their library folder.

This is the same posture as an Obsidian vault:

- **Choosing a vault is required.** Ponds needs the File System Access API
  (desktop Chrome, Edge and other Chromium browsers; Brave behind a flag).
  Browsers without it are not supported.
- **The folder is the source of truth.** Uninstalling Ponds never touches it.
  Reinstalling means choosing the same folder; the cache is rebuilt, and the
  search index is read from the clips' `vectors.json` files. Ponds computes
  only what is missing, with a quiet progress line in the library.
- **Changes made outside Ponds are first-class.** Images and videos dropped
  into the folder become clips. Renames, moves and edits are picked up.
- **Deleting from Ponds moves files to `.ponds/trash/`**, kept for 30 days.
- **No built-in versioning.** Use your sync service or Time Machine.

## Layout

```
<vault>/
  Clips/2026-11-03 Pricing – Linear.webp   ← captures and drops land here
  moodboard/anything.jpg                   ← any image or video anywhere is a clip
  .ponds/
    vault.json                             ← marks the folder as a vault
    clips/<id>/
      clip.json                            ← the clip record (below)
      viewport.webp                        ← full screenshot behind a crop
      page.md                              ← page text at capture time
      vectors.json                         ← search vectors (below)
    trash/<deletedAtMs>-<id>/
      <media file name>
      clip/…                               ← the clip folder as it was
```

- Media files are found recursively. Names starting with `.` (files and folders)
  are skipped, so `.ponds/`, `.git/`, `.obsidian/` and `.DS_Store` never become
  clips. iCloud placeholders (`.Name.jpg.icloud`) count as the file `Name.jpg`
  being present but not downloaded.
- Supported images: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO. Supported videos:
  MP4 (`.mp4`, `.m4v`), WebM (`.webm`), QuickTime (`.mov`). Both by extension.
  Videos over 100 MB are skipped by scans and are not clips.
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
  "media": { "path": "Clips/2026-11-03 Pricing – Linear.webp", "sha256": "9f2c…", "size": 183204, "width": 1240, "height": 820 },
  "note": "Nice pricing toggle",
  "source": { "url": "https://linear.app/pricing", "title": "Pricing – Linear", "domain": "linear.app" },
  "mediaUrl": "https://…/hero.jpg",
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
| `kind` | yes | `element` (picked on a page), `region` (dragged box), `page` (whole visible page, or a card drawn for an X post with no pictures), `image` (saved with "Save Image to Ponds", or a picture from an X post), `video` (a video saved from a page or an X post, its original file as fetched), `recording` (an area of a tab recorded as video by Ponds), `file` (any other image or video in the vault). |
| `created`, `updated` | yes | ISO 8601 UTC. `updated` changes with any edit to the record. |
| `media.path` | yes | Vault-relative, `/`-separated path of the media file. Its extension says whether it is a video. |
| `media.sha256` | yes | Lowercase hex SHA-256 of the media file's bytes. |
| `media.size`, `media.width`, `media.height` | yes | Bytes and pixel size of the media file (for a video, its display size). |
| `media.duration` | videos | Length of the video in seconds. Required when the media file is a video, absent for images. |
| `note` | yes | The user's note, may be empty. |
| `source` | no | Page the clip came from: `url`, `title`, `domain`, optional `favicon`, `description`, `author`, `published`, `site`. Absent for `file`. |
| `mediaUrl` | no | `image` and `video` only: the original file's URL. |
| `context` | no | What was picked or saved (label, visible text, alt text, nearest headings). |
| `anchor` | no | `element`: enough to find the element on the page again. |
| `capture` | no | `element`/`region`: the image file is `crop`, cut from `viewport.webp` (`viewport` size, image pixels; `dpr` = image pixels per CSS pixel). `selection` is the picked area without padding, or `null`. |

Ponds 0.1.0 wrote `media` and `mediaUrl` as `image` and `imageUrl`. Ponds reads
those as the same fields, and writes the names above the next time it changes
the record.

The title of a clip is `source.title`, or, for `file` clips, the media file's
name without its extension (so renaming the file renames the clip).

Rules for anyone reading or writing these files, Ponds included:

- **Keep fields you don't know.** Ponds rewrites a record by reading it,
  changing what it owns and writing everything else back untouched.
- **A record Ponds can't parse is left alone**, never overwritten. While any
  record is unreadable, Ponds doesn't create records for unmatched files, so
  fixing the file by hand restores the clip instead of duplicating it. A
  record whose `id` isn't its folder's name counts as unreadable (a copied
  folder is not a second clip), and so does a `clip.json` iCloud hasn't
  downloaded yet.
- **An empty `clip.json` is no record.** Creating a file makes it empty
  before anything is written, so that is what a failed first write leaves
  behind; it doesn't block new clips.
- Files are written whole (`createWritable` commits on close). `clip.json` is
  written last, so a record never points at a missing viewport or page text.

## `vectors.json`, format `ponds.vectors` version 1

What search by meaning compares, computed from the clip by
[EmbeddingGemma 2](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX).
It appears once the clip is indexed, some time after `clip.json`.

```json
{ "format": "ponds.vectors", "version": 1, "id": "0193f2a0-…", "model": "onnx-community/embeddinggemma-2-ONNX@daa72c51…#fp16", "fingerprint": "…", "visual": [112, -87, …], "meaning": [-301, 45, …] }
```

| Field | Meaning |
|---|---|
| `id` | The clip's id. |
| `model` | Model repository, commit and precision (`fp16` or `q4`). Only vectors from the same repository and commit can be compared. |
| `fingerprint` | What the vectors were computed from: `model`, the media file's SHA-256 and a hash of the text the model saw, joined by `\|`. |
| `visual` | The image or video alone: "looks like this". |
| `meaning` | The image or video with the note, title, page details and opening of the page text: "is about this". |

Each vector is 768 whole numbers: a vector of length 1, times 10,000 and
rounded. The dot product of two of them divided by 100,000,000 is their
cosine similarity. To search, embed `task: search result | query: <words>`
with the same model and compare it with `meaning`.

Unlike the record, this file only holds what can be computed again:

- Ponds uses it only when `fingerprint` fits the clip as it is now, and
  replaces it whole when it doesn't or can't be read.
- An up-to-date file from the same model and precision is left alone, so two
  computers sharing a folder don't keep rewriting it. A computer that can only
  run `q4` never replaces up-to-date `fp16` vectors; it keeps its own in the
  browser.

### Extending the format

New per-clip data goes in new files or folders inside the clip's folder, and
existing files keep their meaning. Data that two devices can add at the same
time, such as comments, takes one file per entry, so a sync service never has
to merge two edits of one file.

## How a record finds its image

The record points at the file (`media.path` + `media.sha256`); the file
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

Deleting a clip in Ponds moves both its media file and its folder to the trash.

A scan shows what it already knows and hashes the rest in the background
(`src/vault/scan.ts`). Two things follow for anyone changing files:

- A file's hash is trusted without reading it when its size and modified time
  haven't changed, or, the first time Ponds sees the file, when the record at
  its path gives the same byte size. A file edited to exactly the same size
  while Ponds wasn't watching is missed until it changes again.
- An edit or a hidden clip waits until every file is hashed, since a file not
  read yet may hold the record's bytes. Until then the record shows as it was.

## What the browser keeps

IndexedDB `ponds-cache` (`src/shared/db.ts`) holds caches Ponds rebuilds from
the vault, a copy of the search vectors among them. The one exception is the outbox: new
clips not yet written to the vault. Captures go there first so saving is
instant even when folder access has to be renewed, and they are written as
soon as Ponds can reach the folder. Vectors made while it can't be reached
wait in the same database, and are written with the next scan.

## Watching for changes

The offscreen document scans the vault when it starts, when the library opens,
when a `FileSystemObserver` reports a change (a hint only; the scan decides),
and every few minutes. A scan only re-hashes files whose size or modified time
changed, so it is cheap when nothing did.
