// Text shown in the library. Pure.

import { baseName, clipTitle } from '../shared/clip';
import type { Clip } from '../shared/types';

/** What we call a clip in words: its note, else its title, else what was picked, else its file name. */
export function clipLabel(clip: Pick<Clip, 'kind' | 'note' | 'source' | 'media' | 'context'>): string {
  return (
    clip.note.trim() ||
    clipTitle(clip) ||
    clip.context?.label.trim() ||
    baseName(clip.media.path) ||
    clip.source?.domain ||
    'Untitled clip'
  );
}

/** The folder a vault path is in, '' at the root: `moodboard/a.jpg` → `moodboard`. */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

/** The quiet second line under a block: the site, or for image files the folder they're in. */
export function sourceLabel(clip: Pick<Clip, 'kind' | 'source' | 'media'>): string {
  if (clip.kind === 'file') return baseName(folderOf(clip.media.path)) || 'Library folder';
  return clip.source?.domain ?? '';
}

/** "0:12", "4:05", "1:02:03": a video's length. */
export function formatDuration(seconds: number): string {
  const total = Math.max(1, Math.round(seconds));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "4032 × 3024 · 3.1 MB · JPEG" for a media file. */
export function fileSummary(width: number, height: number, bytes: number, format: string): string {
  const size = bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${width} × ${height} · ${size} · ${format}`;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600e3],
  ['month', 30 * 24 * 3600e3],
  ['week', 7 * 24 * 3600e3],
  ['day', 24 * 3600e3],
  ['hour', 3600e3],
  ['minute', 60e3],
];

/** "just now", "5 minutes ago", "yesterday", "3 weeks ago". */
export function relativeTime(then: number, now = Date.now(), locale?: string): string {
  const diff = then - now;
  const abs = Math.abs(diff);
  if (abs < 45e3) return 'just now';
  const rtf = new Intl.RelativeTimeFormat(locale ?? 'en', { numeric: 'auto' });
  for (const [unit, ms] of UNITS) {
    if (abs >= ms || unit === 'minute') return rtf.format(Math.round(diff / ms), unit);
  }
  return 'just now';
}

/** Full date and time, for hover titles. */
export function exactTime(then: number, locale?: string): string {
  return new Date(then).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' });
}

/** A published date from page metadata, shown as a date when it parses. */
export function formatPublished(value: string, locale?: string): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return value;
  return new Date(t).toLocaleDateString(locale, { dateStyle: 'long' });
}

/** "5,000" (or "5.000"…) in the user's locale. */
export function formatNumber(n: number, locale?: string): string {
  return n.toLocaleString(locale);
}

/** "1 clip", "5,000 clips", the number in the user's locale. */
export function formatCount(n: number, one: string, many: string, locale?: string): string {
  return `${formatNumber(n, locale)} ${n === 1 ? one : many}`;
}

/** "312 MB", "1.2 GB". */
export function formatBytes(bytes: number): string {
  if (!(bytes > 0)) return '0 MB';
  const mb = bytes / 1024 / 1024;
  if (mb >= 1000) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

const KEY_NAMES: Record<string, string> = {
  period: '.',
  comma: ',',
  space: 'Space',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

const MAC_MODIFIERS: Record<string, string> = {
  macctrl: '⌃',
  ctrl: '⌃',
  control: '⌃',
  command: '⌘',
  cmd: '⌘',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
};

/**
 * Turns a shortcut from `chrome.commands` (or the manifest) into what people
 * read on their keyboard: `⌃ .` on macOS, `Ctrl + .` elsewhere. Chrome
 * already returns glyphs on macOS (`⌃.`); those are spaced out too.
 */
export function formatShortcut(raw: string | undefined, mac: boolean): string {
  return shortcutKeys(raw, mac).join(mac ? ' ' : ' + ');
}

/** The keys of a shortcut, one entry per key, as `formatShortcut` spells them. */
export function shortcutKeys(raw: string | undefined, mac: boolean): string[] {
  const s = (raw ?? '').trim();
  if (!s) return [];
  const parts = s.includes('+') ? s.split('+').map((p) => p.trim()).filter(Boolean) : splitGlyphs(s);
  const keys = parts.map((p) => {
    const lower = p.toLowerCase();
    if (mac && MAC_MODIFIERS[lower]) return MAC_MODIFIERS[lower]!;
    if (!mac && (lower === 'macctrl' || lower === 'control')) return 'Ctrl';
    if (!mac && lower === 'command') return 'Ctrl';
    return KEY_NAMES[lower] ?? p;
  });
  return keys;
}

/** `⌃⇧.` → `['⌃', '⇧', '.']`; `⌘Period` → `['⌘', 'Period']`. */
function splitGlyphs(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length && '⌃⌘⌥⇧'.includes(s[i]!)) out.push(s[i++]!);
  if (i < s.length) out.push(s.slice(i));
  return out;
}

export function isMacPlatform(nav: { userAgent: string; platform?: string } = navigator): boolean {
  return /Mac|iPhone|iPad/.test(nav.platform || nav.userAgent);
}
