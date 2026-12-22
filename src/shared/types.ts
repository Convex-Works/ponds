// The data Ponds keeps. The vault folder is the source of truth
// (docs/vault.md); IndexedDB holds rebuildable caches (shared/db.ts).

/** A rectangle. Units are given where it is used. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * - `element`: picked on the page by pointing and clicking
 * - `region`: a rectangle dragged on the page
 * - `page`: the whole visible page, clipped from the popup, or a card for an X post with no pictures
 * - `image`: an image saved from a page with "Save Image to Ponds", or a picture from an X post, fetched at full size
 * - `video`: a video saved from a page or an X post, its original file fetched as is
 * - `recording`: an area of a tab recorded as video by Ponds
 * - `file`: any other image or video in the vault (dropped onto the library or added in Finder)
 */
export type ClipKind = 'element' | 'region' | 'page' | 'image' | 'video' | 'recording' | 'file';

/** What we know about the page a clip came from. */
export interface PageMeta {
  url: string;
  title: string;
  /** Hostname without `www.`. */
  domain: string;
  favicon?: string;
  description?: string;
  author?: string;
  published?: string;
  site?: string;
}

/** What the picked element or region is and says, used as embedding and search context. */
export interface ElementContext {
  /** e.g. `button`, `image`, `heading`, `text`, `box`, `region`. */
  kind: string;
  /** Short human label, e.g. `button “Add prompts”`. */
  label: string;
  /** Visible text inside the selection, whitespace collapsed, capped at 2,000 chars. */
  text: string;
  /** Alt text / aria-label / title of media inside the selection. */
  alt?: string;
  /** Nearest headings above the selection, closest first, at most 3. */
  headings: string[];
}

/**
 * Enough to find the element again later (not used in alpha, stored for
 * "reopen and highlight" and on-page markers).
 */
export interface Anchor {
  selector: string;
  /** Start of the element's visible text, to confirm a selector match. */
  text: string;
  /** Element box in viewport CSS pixels at capture time. */
  box: Rect;
  scroll: { x: number; y: number };
  viewport: { width: number; height: number };
  dpr: number;
}

/** Output of running Defuddle on the page. */
export interface PageExtract {
  meta: PageMeta;
  /** Main content as Markdown, capped at 100,000 chars. Empty when extraction failed. */
  content: string;
}

/** The clip's media file in the vault: an image, or a video when its extension says so (shared/media.ts `isVideoPath`). */
export interface ClipMedia {
  /** Vault-relative, `/`-separated, e.g. `Clips/2026-11-03 Pricing.webp`. */
  path: string;
  /** Lowercase hex SHA-256 of the file's bytes. */
  sha256: string;
  /** Bytes. */
  size: number;
  width: number;
  height: number;
  /** Videos only: length in seconds. */
  duration?: number;
}

/**
 * For `element` and `region` clips: the image file is `crop`, cut from the
 * full screenshot kept as `.ponds/clips/<id>/viewport.webp`.
 */
export interface CaptureGeometry {
  /** The viewport screenshot's size in image pixels; `dpr` = image pixels per CSS pixel. */
  viewport: { width: number; height: number; dpr: number };
  /** The saved area (selection plus crop padding) in viewport image pixels. */
  crop: Rect;
  /** The selection itself without padding, in viewport image pixels. */
  selection: Rect | null;
}

/**
 * A clip: one image or video in the vault and what Ponds knows about it. On disk it is
 * `.ponds/clips/<id>/clip.json` (+ `page.md`, `viewport.webp`); see
 * docs/vault.md. In the browser it is mirrored in IndexedDB for listing and search.
 */
export interface Clip {
  /** UUIDv7. */
  id: string;
  kind: ClipKind;
  /** Epoch ms. */
  createdAt: number;
  updatedAt: number;
  /** Optional note typed by the user. */
  note: string;
  media: ClipMedia;
  /** The page it came from. Absent for `file` clips. */
  source?: PageMeta;
  /** `image` and `video` clips: the original file's URL (`data:` when it was inline). */
  mediaUrl?: string;
  context?: ElementContext;
  anchor?: Anchor;
  /** `element` and `region` clips only. */
  capture?: CaptureGeometry;
  /** Defuddle Markdown of the page (`page.md`), '' when none. Search and embedding context only. */
  content: string;
}

/** A clip's search index entry: vectors, or why they couldn't be made. Keyed by clip id. */
export type IndexEntry =
  | {
      id: string;
      /** What the vectors were computed from (model, image hash, text prompt); see embedding/fingerprint.ts. */
      fingerprint: string;
      state: 'done';
      model: string;
      /** The image alone: "looks like this". L2-normalised. */
      visual: Float32Array;
      /** Image + note + page/element context: "is about the same thing". L2-normalised. */
      meaning: Float32Array;
      /** The clip's folder has vectors for this fingerprint. Absent: still to be written (vault/writer.ts `saveVectors`). */
      written?: true;
    }
  | { id: string; fingerprint: string; state: 'failed'; error: string };

export type ClipVectors = Extract<IndexEntry, { state: 'done' }>;

/** A clip that isn't in the vault yet: saved instantly, written when the folder can be reached. */
export interface OutboxEntry {
  id: string;
  clip: Clip;
  /** The bytes of `clip.media`. */
  media: Blob;
  /**
   * Videos: a WebP still for the grid. Never written to the folder: once the
   * clip is, it becomes the clip's display copy (`thumbs`).
   */
  poster?: Blob;
  /** `element`/`region` clips: the full screenshot. */
  viewport?: Blob;
  queuedAt: number;
}

/** What a scan learned about a media file, so it isn't hashed again while unchanged. 0×0 when it can't be decoded. */
export interface FileEntry {
  path: string;
  size: number;
  lastModified: number;
  sha256: string;
  width: number;
  height: number;
  /** Videos only, in seconds. */
  duration?: number;
}

/** The chosen vault folder. */
export interface VaultConfig {
  handle: FileSystemDirectoryHandle;
  /** The folder's name, for display. */
  name: string;
  connectedAt: number;
}

export interface Settings {
  /** Extra space around a selection when cropping, in CSS pixels. */
  cropPadding: number;
  /** Clip posts as they are bookmarked on X. Needs access to x.com, asked for when it's turned on. */
  clipXBookmarks: boolean;
  /** Bookmarks and syncs save a post's video whole, not its still. Off by default: a sync could fill the folder. */
  clipXVideos: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  cropPadding: 24,
  clipXBookmarks: false,
  clipXVideos: false,
};
