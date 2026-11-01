// Pure formatting helpers for the popup, onboarding and settings pages.
// No browser APIs here, so they can be unit tested.

import type { ModelStatus } from '../shared/messages';

// ── Shortcuts ────────────────────────────────────────────────────────────

const MAC_MODIFIERS: Record<string, string> = {
  macctrl: '⌃',
  // In manifest syntax "Ctrl" means Command on macOS.
  ctrl: '⌘',
  command: '⌘',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
};

const OTHER_MODIFIERS: Record<string, string> = {
  macctrl: 'Ctrl',
  ctrl: 'Ctrl',
  command: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
};

const KEY_NAMES: Record<string, string> = {
  period: '.',
  comma: ',',
  space: 'Space',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  home: 'Home',
  end: 'End',
  pageup: 'Page Up',
  pagedown: 'Page Down',
  insert: 'Insert',
  delete: 'Delete',
  tab: 'Tab',
};

const MAC_SYMBOLS = new Set(['⌃', '⌘', '⌥', '⇧']);

export interface FormattedShortcut {
  /** One entry per key cap, modifiers first. */
  keys: string[];
  /** The whole shortcut as one string: `⌃.` on macOS, `Ctrl+.` elsewhere. */
  text: string;
}

/**
 * Formats a command shortcut for display. Accepts manifest syntax
 * (`MacCtrl+Period`, `Ctrl+Shift+Y`), Chrome's localised text on Windows and
 * Linux (`Ctrl+.`) and its symbol text on macOS (`⌃.`, `⇧⌘Y`).
 * Returns `null` when no shortcut is bound.
 */
export function formatShortcut(shortcut: string | undefined | null, mac: boolean): FormattedShortcut | null {
  const raw = (shortcut ?? '').trim();
  if (!raw) return null;

  let parts: string[];
  if (raw.length > 1 && !raw.includes('+') && MAC_SYMBOLS.has(raw[0]!)) {
    // macOS symbol form: modifiers are single glyphs, the rest is the key.
    parts = [];
    let i = 0;
    while (i < raw.length && MAC_SYMBOLS.has(raw[i]!)) parts.push(raw[i++]!);
    parts.push(raw.slice(i));
  } else {
    // "Ctrl++" style (plus as the key) is kept intact.
    parts = raw.split(/\+(?!$)/);
  }

  const modifiers = mac ? MAC_MODIFIERS : OTHER_MODIFIERS;
  const keys = parts
    .filter((p) => p !== '')
    .map((part) => {
      if (MAC_SYMBOLS.has(part)) return mac ? part : symbolToName(part);
      const lower = part.toLowerCase();
      return modifiers[lower] ?? KEY_NAMES[lower] ?? (part.length === 1 ? part.toUpperCase() : part);
    });
  if (keys.length === 0) return null;

  return { keys, text: mac ? keys.join('') : keys.join('+') };
}

function symbolToName(symbol: string): string {
  return { '⌃': 'Ctrl', '⌘': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' }[symbol] ?? symbol;
}

/** True on macOS, from a `navigator.userAgent`/`platform` string. */
export function isMacPlatform(platform: string): boolean {
  return /mac/i.test(platform);
}

// ── Bytes and progress ───────────────────────────────────────────────────

/** `412 MB`, `1.2 GB`, `640 KB`. Decimal units, as browsers show downloads. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = unit >= 3 && value < 10 ? 1 : 0;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** Whole percent 0–100, or `null` when the total is unknown. */
export function percentOf(progress: { loaded: number; total: number } | undefined): number | null {
  if (!progress || !(progress.total > 0)) return null;
  return Math.max(0, Math.min(100, Math.floor((progress.loaded / progress.total) * 100)));
}

// ── Model status ─────────────────────────────────────────────────────────

export interface ModelSummary {
  /** Short status text, sentence case. */
  label: string;
  /** 0–100 while downloading with a known total, else `null`. */
  percent: number | null;
  /** Something is happening; show progress. */
  busy: boolean;
  /** Needs the user's attention. */
  problem: boolean;
}

export function summarizeModel(status: ModelStatus | null | undefined): ModelSummary {
  if (!status) return { label: 'Checking', percent: null, busy: false, problem: false };
  switch (status.state) {
    case 'idle':
      return { label: 'Not downloaded yet', percent: null, busy: false, problem: false };
    case 'downloading': {
      const percent = percentOf(status.progress);
      return { label: percent === null ? 'Downloading' : `Downloading, ${percent}%`, percent, busy: true, problem: false };
    }
    case 'loading':
      return { label: 'Preparing on the GPU', percent: null, busy: true, problem: false };
    case 'ready':
      return { label: 'Ready', percent: null, busy: false, problem: false };
    case 'unsupported':
      return { label: 'Needs WebGPU', percent: null, busy: false, problem: true };
    case 'error':
      return { label: 'Couldn’t load', percent: null, busy: false, problem: true };
  }
}

// ── Pages ────────────────────────────────────────────────────────────────

/**
 * Whether Ponds can run on a tab with this URL. Browser pages, other
 * extensions, the Chrome Web Store and the built-in PDF viewer are closed to
 * extensions.
 */
export function canCaptureUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) return false;
  const host = parsed.hostname;
  if (host === 'chromewebstore.google.com') return false;
  if (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return false;
  if (host === 'microsoftedge.microsoft.com' && parsed.pathname.startsWith('/addons')) return false;
  if (/\.pdf$/i.test(parsed.pathname)) return false;
  return true;
}

/**
 * A URL shortened for display: no scheme, no `www.`, no trailing slash, cut
 * in the middle of the path when longer than `max` characters.
 */
export function displayUrl(url: string, max = 48): string {
  let text: string;
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      text = u.hostname.replace(/^www\./, '') + u.pathname + u.search;
      text = text.replace(/\/$/, '');
    } else {
      text = url;
    }
  } catch {
    text = url;
  }
  if (text.length <= max) return text;
  const keepEnd = Math.floor((max - 1) / 3);
  const keepStart = max - 1 - keepEnd;
  return `${text.slice(0, keepStart)}…${text.slice(text.length - keepEnd)}`;
}

/** A published date as `12 March 2025` when it parses, else the text as given. */
export function formatPublished(value: string | undefined, locale?: string): string {
  if (!value) return '';
  const trimmed = value.trim();
  // Only reformat ISO-like dates; free text ("Spring 2024") is kept.
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed;
  const date = new Date(trimmed.length === 10 ? `${trimmed}T00:00:00` : trimmed);
  if (Number.isNaN(date.getTime())) return trimmed;
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}
