// The vault's on-disk format (docs/vault.md): where things live, and
// `clip.json` / `vectors.json` / `vault.json` reading and writing. Pure, no file system access.

import { isVideoPath } from '../shared/media';
import { EMBEDDING_DIM } from '../shared/model';
import type { Clip, ClipKind, ClipVectors, Rect } from '../shared/types';

export const PONDS_DIR = '.ponds';
export const CLIPS_DIR = '.ponds/clips';
export const TRASH_DIR = '.ponds/trash';
export const VAULT_FILE = '.ponds/vault.json';
/** Where Ponds puts the files it adds (captures, saved images, library drops). */
export const NEW_CLIPS_DIR = 'Clips';
export const CLIP_FILE = 'clip.json';
export const VIEWPORT_FILE = 'viewport.webp';
export const PAGE_FILE = 'page.md';
export const VECTORS_FILE = 'vectors.json';
/** Trashed clips are removed after this long. */
export const TRASH_DAYS = 30;

export const CLIP_FORMAT = 'ponds.clip';
export const CLIP_VERSION = 1;
export const VECTORS_FORMAT = 'ponds.vectors';
export const VECTORS_VERSION = 1;
/** Vectors are stored as whole numbers: a third of the size, and search results stay the same. */
const VECTOR_SCALE = 10_000;
export const VAULT_FORMAT = 'ponds.vault';
export const VAULT_VERSION = 1;

export function clipDir(id: string): string {
  return `${CLIPS_DIR}/${id}`;
}

/** A clip record that isn't valid version-1 JSON. Ponds leaves such files untouched. */
export class ClipFormatError extends Error {}

/** A record as read from disk: the clip (without page text) and the whole JSON object, unknown fields included. */
export interface ParsedClip {
  clip: Omit<Clip, 'content'>;
  raw: Record<string, unknown>;
}

const KINDS: readonly ClipKind[] = ['element', 'region', 'page', 'image', 'video', 'recording', 'file'];
const HASH = /^[a-f0-9]{64}$/;

type Json = Record<string, any>;
const object = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const number = (v: unknown): v is number => finite(v) && v >= 0;
const optionalString = (v: unknown) => v === undefined || string(v);
const rect = (v: unknown): v is Rect => object(v) && finite(v.x) && finite(v.y) && number(v.width) && number(v.height);
const size = (v: unknown) => object(v) && number(v.width) && number(v.height);

/** A safe vault-relative path: `/`-separated, no empty, `.` or `..` segments, no backslashes. */
export function validPath(path: unknown): path is string {
  if (!string(path) || !path || path.includes('\\')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function time(v: unknown): number {
  if (!string(v)) return NaN;
  return Date.parse(v);
}

/** Reads a `clip.json`. Throws `ClipFormatError` when it isn't a valid version-1 record. */
export function parseClip(text: string): ParsedClip {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ClipFormatError('Not valid JSON');
  }
  if (!object(json) || json.format !== CLIP_FORMAT) throw new ClipFormatError('Not a Ponds clip record');
  if (json.version !== CLIP_VERSION) throw new ClipFormatError(`Unsupported version ${String(json.version)}`);
  // Ponds 0.1.0's names, from before a clip could be a video. The next edit writes the current ones.
  const { image, imageUrl, ...rest } = json;
  const raw = json.media === undefined && image !== undefined ? { ...rest, media: image, mediaUrl: imageUrl } as Json : json;
  const fail = (what: string): never => {
    throw new ClipFormatError(`Invalid ${what}`);
  };

  if (!string(raw.id) || !raw.id) fail('id');
  if (!KINDS.includes(raw.kind)) fail('kind');
  const createdAt = time(raw.created);
  const updatedAt = time(raw.updated);
  if (!Number.isFinite(createdAt)) fail('created');
  if (!Number.isFinite(updatedAt)) fail('updated');
  const media = raw.media;
  if (!object(media) || !validPath(media.path) || !string(media.sha256) || !HASH.test(media.sha256) ||
    !number(media.size) || !number(media.width) || !number(media.height)) fail('media');
  const video = isVideoPath(media.path);
  if (video && !number(media.duration)) fail('media.duration');
  if (!string(raw.note)) fail('note');

  const clip: Omit<Clip, 'content'> = {
    id: raw.id,
    kind: raw.kind,
    createdAt,
    updatedAt,
    note: raw.note,
    media: { path: media.path, sha256: media.sha256, size: media.size, width: media.width, height: media.height },
  };
  if (video) clip.media.duration = media.duration;

  if (raw.source !== undefined) {
    const s = raw.source;
    if (!object(s) || !string(s.url) || !string(s.title) || !string(s.domain) ||
      !['favicon', 'description', 'author', 'published', 'site'].every((key) => optionalString(s[key]))) fail('source');
    clip.source = { url: s.url, title: s.title, domain: s.domain };
    for (const key of ['favicon', 'description', 'author', 'published', 'site'] as const) {
      if (s[key] !== undefined) clip.source[key] = s[key];
    }
  }
  if (raw.mediaUrl !== undefined) {
    if (!string(raw.mediaUrl)) fail('mediaUrl');
    clip.mediaUrl = raw.mediaUrl;
  }
  if (raw.context !== undefined) {
    const c = raw.context;
    if (!object(c) || !string(c.kind) || !string(c.label) || !string(c.text) || !optionalString(c.alt) ||
      !Array.isArray(c.headings) || !c.headings.every(string)) fail('context');
    clip.context = { kind: c.kind, label: c.label, text: c.text, headings: [...c.headings] };
    if (c.alt !== undefined) clip.context.alt = c.alt;
  }
  if (raw.anchor !== undefined) {
    const a = raw.anchor;
    if (!object(a) || !string(a.selector) || !string(a.text) || !rect(a.box) || !object(a.scroll) ||
      !finite(a.scroll.x) || !finite(a.scroll.y) || !size(a.viewport) || !number(a.dpr)) fail('anchor');
    clip.anchor = {
      selector: a.selector,
      text: a.text,
      box: pickRect(a.box),
      scroll: { x: a.scroll.x, y: a.scroll.y },
      viewport: { width: a.viewport.width, height: a.viewport.height },
      dpr: a.dpr,
    };
  }
  if (raw.capture !== undefined) {
    const g = raw.capture;
    if (!object(g) || !size(g.viewport) || !number(g.viewport.dpr) || !rect(g.crop) ||
      !(g.selection === null || rect(g.selection))) fail('capture');
    clip.capture = {
      viewport: { width: g.viewport.width, height: g.viewport.height, dpr: g.viewport.dpr },
      crop: pickRect(g.crop),
      selection: g.selection === null ? null : pickRect(g.selection),
    };
  }
  return { clip, raw };
}

function pickRect(r: Rect): Rect {
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/** Keys `serializeClip` owns. Everything else in `raw` is written back untouched. */
const OWNED = ['format', 'version', 'id', 'kind', 'created', 'updated', 'media', 'note', 'source', 'mediaUrl', 'context', 'anchor', 'capture'] as const;

/**
 * Writes a clip as `clip.json` text. Pass the `raw` object it was read from
 * so fields Ponds doesn't know survive. Page text is not part of it (`page.md`).
 */
export function serializeClip(clip: Omit<Clip, 'content'> | Clip, raw: Record<string, unknown> = {}): string {
  const out: Record<string, unknown> = {};
  const owned: Record<string, unknown> = {
    format: CLIP_FORMAT,
    version: CLIP_VERSION,
    id: clip.id,
    kind: clip.kind,
    created: new Date(clip.createdAt).toISOString(),
    updated: new Date(clip.updatedAt).toISOString(),
    media: { ...clip.media },
    note: clip.note,
    source: clip.source,
    mediaUrl: clip.mediaUrl,
    context: clip.context,
    anchor: clip.anchor,
    capture: clip.capture,
  };
  // Known fields first, in a stable order; then unknown ones as they were.
  for (const key of OWNED) if (owned[key] !== undefined) out[key] = owned[key];
  for (const [key, value] of Object.entries(raw)) if (!(OWNED as readonly string[]).includes(key)) out[key] = value;
  return `${JSON.stringify(out, null, 2)}\n`;
}

export function serializeVectors({ id, model, fingerprint, visual, meaning }: ClipVectors): string {
  const whole = (vector: Float32Array) => Array.from(vector, (x) => Math.round(x * VECTOR_SCALE));
  return `${JSON.stringify({ format: VECTORS_FORMAT, version: VECTORS_VERSION, id, model, fingerprint, visual: whole(visual), meaning: whole(meaning) })}\n`;
}

/** Reads a `vectors.json`. Undefined when it isn't one this version can use: Ponds then computes the vectors again. */
export function parseVectors(text: string): ClipVectors | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const vector = (v: unknown): v is number[] => Array.isArray(v) && v.length === EMBEDDING_DIM && v.every(finite) && v.some((x) => x !== 0);
  if (!object(raw) || raw.format !== VECTORS_FORMAT || raw.version !== VECTORS_VERSION || !string(raw.id) ||
    !string(raw.model) || !string(raw.fingerprint) || !vector(raw.visual) || !vector(raw.meaning)) return undefined;
  const unit = (v: number[]) => Float32Array.from(v, (x) => x / VECTOR_SCALE);
  return { id: raw.id, fingerprint: raw.fingerprint, state: 'done', model: raw.model, visual: unit(raw.visual), meaning: unit(raw.meaning) };
}

export function serializeVault(now = Date.now()): string {
  return `${JSON.stringify({ format: VAULT_FORMAT, version: VAULT_VERSION, created: new Date(now).toISOString() }, null, 2)}\n`;
}

/** True when the text is a `vault.json` this version understands. */
export function isVaultFile(text: string): boolean {
  try {
    const v = JSON.parse(text);
    return object(v) && v.format === VAULT_FORMAT && v.version === VAULT_VERSION;
  } catch {
    return false;
  }
}

// ── names ──

/** Skipped by scans: dotfiles and dot-folders (`.ponds`, `.git`, `.obsidian`, `.DS_Store`). */
export function isHiddenName(name: string): boolean {
  return name.startsWith('.');
}

/** iCloud's stand-in for a file that isn't downloaded: `.Photo.jpg.icloud` → `Photo.jpg`. */
export function icloudOriginal(name: string): string | undefined {
  const match = /^\.(.+)\.icloud$/.exec(name);
  return match?.[1];
}

/** File extensions Ponds writes, by MIME type. */
export const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

const MAX_NAME = 80;

/**
 * A file name (without extension) that works on macOS, Windows and Linux:
 * no path or reserved characters, no control characters, no leading dot,
 * no trailing dot or space, at most 80 characters. '' when nothing is left.
 */
export function safeFileName(text: string): string {
  let name = text
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  if (name.length > MAX_NAME) {
    // By code point, so an emoji is never cut in half (a lone surrogate isn't a valid file name).
    const cut = Array.from(name).slice(0, MAX_NAME).join('');
    const space = cut.lastIndexOf(' ');
    name = space > MAX_NAME * 0.6 ? cut.slice(0, space) : cut;
  }
  name = name.replace(/[.\s]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) name = `${name} clip`;
  return name;
}

/** `Clips/2026-11-03 Pricing – Linear.webp`, dated in local time. */
export function newClipPath(title: string, createdAt: number, extension: string): string {
  const d = new Date(createdAt);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const name = safeFileName(title);
  return `${NEW_CLIPS_DIR}/${date}${name ? ` ${name}` : ' Clip'}.${extension}`;
}

/** `Clips/photo.jpg` for a dropped file, keeping its name where it is safe. */
export function droppedFilePath(fileName: string, extension: string): string {
  const base = safeFileName(fileName.replace(/\.[a-z0-9]{1,5}$/i, '')) || 'Clip';
  return `${NEW_CLIPS_DIR}/${base}.${extension}`;
}

/** The `n`th alternative for a taken path: `Clips/a.webp` → `Clips/a 2.webp`. */
export function alternativePath(path: string, n: number): string {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  if (dot <= slash + 1) return `${path} ${n}`;
  return `${path.slice(0, dot)} ${n}${path.slice(dot)}`;
}
