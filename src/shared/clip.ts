// Things every part of Ponds derives from a clip the same way. Pure.

import { isVideoPath } from './media';
import type { Clip } from './types';

/** The last path segment: `moodboard/a.jpg` → `a.jpg`. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * A title from a file name: no extension, separators as spaces. Names a
 * camera or tool made up (IMG_2034, DSC00012, PXL_20261101_…, hashes,
 * bare numbers) say nothing, so they give no title and the model sees
 * only the image.
 */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
  const generated =
    /^(img|dsc|dscn|dscf|pxl|mvimg|photo|image|screenshot|screen shot|scan|untitled|capture|frame)?[\s_-]*[\d_\s.-]{3,}$/i.test(base) ||
    /^[0-9a-f]{12,}$/i.test(base.replace(/[-_]/g, '')) ||
    /^(img|dsc|pxl|signal|whatsapp image)[\s_-]/i.test(base) ||
    /^(screenshot|screen shot|cleanshot)\b.*\d{2}[.:]\d{2}/i.test(base) ||
    /^(image|img|photo|picture|pic|untitled|download|file|screenshot)(\s*\(\d+\))?$/i.test(base);
  if (generated) return '';
  return base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * A clip's title: its page's title, or for `file` clips the file name
 * (so renaming the file renames the clip). '' when there is nothing useful.
 */
export function clipTitle(clip: Pick<Clip, 'kind' | 'source' | 'media'>): string {
  if (clip.kind === 'file') return titleFromFileName(baseName(clip.media.path));
  return clip.source?.title.trim() ?? '';
}

/** Whether the clip's file is a video (by its extension, docs/vault.md). */
export function isVideoClip(clip: Pick<Clip, 'media'>): boolean {
  return isVideoPath(clip.media.path);
}
