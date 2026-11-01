// The data Ponds keeps. Everything lives in IndexedDB in the extension's
// origin (see db.ts). Fields are designed to survive a later sync backend:
// stable ids, timestamps, soft deletes and a schema version.

export const SCHEMA_VERSION = 1;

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
 * - `page`: the whole visible page, clipped from the popup
 * - `upload`: an image file dropped onto the library
 * - `image`: an image saved from a page with "Save Image to Ponds", fetched at full size
 */
export type ItemKind = 'element' | 'region' | 'page' | 'upload' | 'image';

/** The original of an `image` item, as fetched from the page. */
export interface ImageSource {
  src: string;
  /** e.g. `image/jpeg`. */
  type: string;
  /** Bytes. */
  size: number;
}

/** The file an `upload` item came from. */
export interface UploadSource {
  fileName: string;
  /** e.g. `image/jpeg`. */
  type: string;
  /** Bytes. */
  size: number;
  /** The file's own modification time, epoch ms. */
  lastModified: number;
}

/** What we know about the page an item came from. */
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

export type EmbeddingState = 'pending' | 'done' | 'failed';

export interface Item {
  id: string;
  schemaVersion: number;
  kind: ItemKind;
  /** Epoch ms. */
  createdAt: number;
  updatedAt: number;
  /** Soft delete. Deleted items are hidden everywhere. */
  deletedAt: number | null;

  /** Optional note typed by the user. */
  note: string;
  /** For `upload` items: url and domain are empty, title comes from the file name. */
  page: PageMeta;
  /** Only for `upload` items. */
  file?: UploadSource;
  /** Only for `image` items. */
  image?: ImageSource;
  context?: ElementContext;
  /** Defuddle Markdown of the page. Search and embedding context only; never shown as an article. */
  content: string;
  anchor?: Anchor;

  /** Size of the stored viewport screenshot in image pixels. */
  screenshot: { width: number; height: number; dpr: number };
  /**
   * The clipped area in screenshot (image) pixels, with the crop padding
   * applied and clamped to the image. `null` for `page`, `upload` and `image` items (whole image).
   */
  crop: Rect | null;
  /** The selection itself without padding, in screenshot pixels. `null` for `page` items. */
  selection: Rect | null;

  embedding: {
    state: EmbeddingState;
    /** Model id + revision that produced the stored vectors. */
    model?: string;
    error?: string;
    updatedAt?: number;
  };
}

/** Image blobs for an item, kept apart from the item so listing stays light. */
export interface ItemImages {
  id: string;
  /**
   * The whole visible viewport at save time, WebP. For `upload` and `image`
   * items, the original image untouched.
   */
  viewport: Blob;
  /**
   * The crop area cut from the viewport, WebP. Same as viewport for `page`
   * items. For `upload` items, a display copy no larger than 2048px.
   */
  crop: Blob;
}

/** Embedding vectors for an item. Both are L2-normalised. */
export interface ItemVectors {
  id: string;
  model: string;
  /** The crop image alone: "looks like this". */
  visual: Float32Array;
  /** Crop image + note + page/element context: "is about the same thing". */
  meaning: Float32Array;
}

export interface Settings {
  /** Extra space around a selection when cropping, in CSS pixels. */
  cropPadding: number;
}

export const DEFAULT_SETTINGS: Settings = {
  cropPadding: 24,
};
