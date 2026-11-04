// Path-based helpers over a FileSystemDirectoryHandle (the vault root).
// Paths are vault-relative and `/`-separated (see format.ts `validPath`).

import { icloudOriginal, isHiddenName } from './format';

export function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

function split(path: string): { dirs: string[]; name: string } {
  const parts = path.split('/');
  const name = parts.pop()!;
  return { dirs: parts, name };
}

/** The directory at `path` ('' is the root). Throws NotFoundError unless `create`. */
export async function dirAt(root: FileSystemDirectoryHandle, path: string, create = false): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  if (!path) return dir;
  for (const part of path.split('/')) dir = await dir.getDirectoryHandle(part, { create });
  return dir;
}

/** The file handle at `path`. Throws NotFoundError unless `create` (which also creates parent folders). */
export async function fileAt(root: FileSystemDirectoryHandle, path: string, create = false): Promise<FileSystemFileHandle> {
  const { dirs, name } = split(path);
  const dir = await dirAt(root, dirs.join('/'), create);
  return dir.getFileHandle(name, { create });
}

/** The file at `path`. Throws NotFoundError when it doesn't exist. */
export async function readFile(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  return (await fileAt(root, path)).getFile();
}

/** The text of the file at `path`, or undefined when it doesn't exist. */
export async function readText(root: FileSystemDirectoryHandle, path: string): Promise<string | undefined> {
  try {
    return await (await readFile(root, path)).text();
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

export async function exists(root: FileSystemDirectoryHandle, path: string): Promise<boolean> {
  try {
    await fileAt(root, path);
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    // A folder with that name also makes the path taken.
    if (error instanceof DOMException && error.name === 'TypeMismatchError') return true;
    throw error;
  }
}

/**
 * Writes a whole file, creating parent folders. `createWritable` writes to a
 * temporary file and swaps it in on close, so a failed write leaves the old
 * file intact. Returns the written file (for its size and modified time).
 */
export async function writeFile(root: FileSystemDirectoryHandle, path: string, data: Blob | string): Promise<File> {
  const handle = await fileAt(root, path, true);
  const stream = await handle.createWritable();
  try {
    await stream.write(data);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
  return handle.getFile();
}

/** Removes a file. Missing files are fine. */
export async function removeFile(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const { dirs, name } = split(path);
  try {
    await (await dirAt(root, dirs.join('/'))).removeEntry(name);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

/** Removes a folder and everything in it. Missing folders are fine. */
export async function removeDir(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const { dirs, name } = split(path);
  try {
    await (await dirAt(root, dirs.join('/'))).removeEntry(name, { recursive: true });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

/** Copies a file (there is no reliable cross-folder move for local files). */
export async function copyFile(root: FileSystemDirectoryHandle, from: string, to: string): Promise<void> {
  await writeFile(root, to, await readFile(root, from));
}

/** Copies a folder's files and subfolders into `to`. */
export async function copyDir(root: FileSystemDirectoryHandle, from: string, to: string): Promise<void> {
  const source = await dirAt(root, from);
  for await (const [name, handle] of source.entries()) {
    if (handle.kind === 'file') await writeFile(root, `${to}/${name}`, await (handle as FileSystemFileHandle).getFile());
    else await copyDir(root, `${from}/${name}`, `${to}/${name}`);
  }
}

/** Names of the entries directly in a folder, or [] when it doesn't exist. */
export async function list(root: FileSystemDirectoryHandle, path: string): Promise<{ name: string; kind: 'file' | 'directory' }[]> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await dirAt(root, path);
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  const out: { name: string; kind: 'file' | 'directory' }[] = [];
  for await (const [name, handle] of dir.entries()) out.push({ name, kind: handle.kind });
  return out;
}

export interface WalkedFile {
  /** Vault-relative path. For an iCloud placeholder, the path of the file it stands for. */
  path: string;
  handle: FileSystemFileHandle;
  /** An iCloud placeholder: the real file isn't downloaded, so it can't be read. */
  placeholder: boolean;
}

/**
 * Every file in the vault, depth first, skipping hidden names (dotfiles and
 * dot-folders such as `.ponds`) except iCloud placeholders, which are reported
 * as the file they stand for.
 */
export async function* walk(root: FileSystemDirectoryHandle, prefix = ''): AsyncGenerator<WalkedFile> {
  const dir = await dirAt(root, prefix);
  for await (const [name, handle] of dir.entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      if (!isHiddenName(name)) yield* walk(root, path);
      continue;
    }
    const original = icloudOriginal(name);
    if (original) yield { path: prefix ? `${prefix}/${original}` : original, handle: handle as FileSystemFileHandle, placeholder: true };
    else if (!isHiddenName(name)) yield { path, handle: handle as FileSystemFileHandle, placeholder: false };
  }
}
