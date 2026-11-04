// Reading and rewriting `.ponds/clips/<id>/clip.json` and `page.md`, keeping
// fields Ponds doesn't know (docs/vault.md). Shared by the scan and the writer.

import type { Clip } from '../shared/types';
import { CLIP_FILE, ClipFormatError, clipDir, PAGE_FILE, parseClip, serializeClip, type ParsedClip } from './format';
import { readText, removeFile, writeFile } from './fs';

/** A clip as `clip.json` holds it: everything but the page text. */
export type ClipRecord = Omit<Clip, 'content'>;

export const recordPath = (id: string) => `${clipDir(id)}/${CLIP_FILE}`;
export const pagePath = (id: string) => `${clipDir(id)}/${PAGE_FILE}`;

/**
 * The record of clip `id`, or undefined when there is none. An empty file
 * counts as none: creating a file makes it empty before it is written, so
 * that is what a failed first write leaves. Throws `ClipFormatError` when it
 * can't be parsed, including when its id isn't its folder's name (a copied
 * folder is not a second clip).
 */
export async function readRecord(root: FileSystemDirectoryHandle, id: string): Promise<ParsedClip | undefined> {
  const text = await readText(root, recordPath(id));
  if (text === undefined || !text.trim()) return undefined;
  const parsed = parseClip(text);
  if (parsed.clip.id !== id) throw new ClipFormatError('Record id does not match its folder');
  return parsed;
}

export async function writeRecord(root: FileSystemDirectoryHandle, clip: ClipRecord | Clip, raw: Record<string, unknown> = {}): Promise<void> {
  const { content: _, ...record } = clip as Clip;
  await writeFile(root, recordPath(clip.id), serializeClip(record, raw));
}

/**
 * Read-modify-write of a record: re-reads it right before writing so nothing
 * written since by someone else is lost. Undefined when the record is gone or
 * can't be parsed (it is then left alone).
 */
export async function rewriteRecord(
  root: FileSystemDirectoryHandle,
  id: string,
  change: (clip: ClipRecord) => void,
): Promise<ClipRecord | undefined> {
  let parsed: ParsedClip | undefined;
  try {
    parsed = await readRecord(root, id);
  } catch (error) {
    if (error instanceof ClipFormatError) return undefined;
    throw error;
  }
  if (!parsed) return undefined;
  change(parsed.clip);
  await writeRecord(root, parsed.clip, parsed.raw);
  return parsed.clip;
}

/** Writes `page.md`, or removes it when there is no page text. */
export async function writePage(root: FileSystemDirectoryHandle, id: string, content: string): Promise<void> {
  if (content) await writeFile(root, pagePath(id), content);
  else await removeFile(root, pagePath(id));
}

export async function readPage(root: FileSystemDirectoryHandle, id: string): Promise<string> {
  return (await readText(root, pagePath(id))) ?? '';
}
