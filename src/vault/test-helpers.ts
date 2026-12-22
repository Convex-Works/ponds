// Test doubles for the vault: an in-memory folder that behaves like a
// FileSystemDirectoryHandle where Ponds relies on it, and clip fixtures.

import type { Clip, OutboxEntry } from '../shared/types';

interface Shared {
  permission: PermissionState;
  /** Paths whose writes fail (QuotaExceededError on write, the old file stays). */
  failWrites: Set<string>;
  /** Paths that can't be read (NotReadableError), like a file another app holds. */
  unreadable: Set<string>;
  /** Paths in the order their writes were committed. */
  writes: string[];
  /** Modification clock: every committed write gets a later time. */
  clock: number;
}

const notFound = (what: string) => new DOMException(`${what} not found`, 'NotFoundError');
const mismatch = (what: string) => new DOMException(`${what} is the wrong kind`, 'TypeMismatchError');

class MemoryFile {
  kind = 'file' as const;
  constructor(private dir: MemoryDirectory, public name: string) {}
  private get path() {
    return this.dir.childPath(this.name);
  }
  async getFile(): Promise<File> {
    const file = this.dir.files.get(this.name);
    if (!file) throw notFound(this.name);
    if (this.dir.shared.unreadable.has(this.path)) throw new DOMException('Not readable', 'NotReadableError');
    return file;
  }
  async createWritable() {
    const shared = this.dir.shared;
    const path = this.path;
    let pending: Blob = new Blob();
    return {
      write: async (data: Blob | string) => {
        if (shared.failWrites.has(path)) throw new DOMException('Disk full', 'QuotaExceededError');
        pending = data instanceof Blob ? data : new Blob([data]);
      },
      close: async () => {
        this.dir.files.set(this.name, new File([pending], this.name, { type: pending.type, lastModified: ++shared.clock }));
        shared.writes.push(path);
      },
      abort: async () => {},
    };
  }
}

/** A folder in memory with commit-on-close writes, permissions and injectable failures. */
export class MemoryDirectory {
  kind = 'directory' as const;
  files = new Map<string, File>();
  directories = new Map<string, MemoryDirectory>();
  shared: Shared;

  constructor(public name = 'Vault', private prefix = '', shared?: Shared) {
    this.shared = shared ?? { permission: 'granted', failWrites: new Set(), unreadable: new Set(), writes: [], clock: 1000 };
  }

  get handle(): FileSystemDirectoryHandle {
    return this as unknown as FileSystemDirectoryHandle;
  }
  set permission(state: PermissionState) {
    this.shared.permission = state;
  }
  get writes(): string[] {
    return this.shared.writes;
  }

  childPath(name: string): string {
    return this.prefix ? `${this.prefix}/${name}` : name;
  }

  async queryPermission(): Promise<PermissionState> {
    return this.shared.permission;
  }
  async requestPermission(): Promise<PermissionState> {
    return this.shared.permission;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (this.directories.has(name)) throw mismatch(name);
    if (!this.files.has(name)) {
      if (!options?.create) throw notFound(name);
      this.files.set(name, new File([], name, { lastModified: ++this.shared.clock }));
    }
    return new MemoryFile(this, name);
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<MemoryDirectory> {
    if (this.files.has(name)) throw mismatch(name);
    if (!this.directories.has(name)) {
      if (!options?.create) throw notFound(name);
      this.directories.set(name, new MemoryDirectory(name, this.childPath(name), this.shared));
    }
    return this.directories.get(name)!;
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    if (this.files.delete(name)) return;
    const dir = this.directories.get(name);
    if (!dir) throw notFound(name);
    if (!options?.recursive && (dir.files.size || dir.directories.size)) {
      throw new DOMException('Folder not empty', 'InvalidModificationError');
    }
    this.directories.delete(name);
  }

  async *entries(): AsyncGenerator<[string, MemoryFile | MemoryDirectory]> {
    for (const name of [...this.files.keys()]) yield [name, new MemoryFile(this, name)];
    for (const [name, dir] of [...this.directories]) yield [name, dir];
  }
  async *keys(): AsyncGenerator<string> {
    for await (const [name] of this.entries()) yield name;
  }
  async *values(): AsyncGenerator<MemoryFile | MemoryDirectory> {
    for await (const [, handle] of this.entries()) yield handle;
  }

  // ── test conveniences (by vault-relative path) ──

  private parent(path: string, create: boolean): { dir: MemoryDirectory | undefined; name: string } {
    const parts = path.split('/');
    const name = parts.pop()!;
    let dir: MemoryDirectory | undefined = this;
    for (const part of parts) {
      let next: MemoryDirectory | undefined = dir.directories.get(part);
      if (!next && create) {
        next = new MemoryDirectory(part, dir.childPath(part), this.shared);
        dir.directories.set(part, next);
      }
      dir = next;
      if (!dir) break;
    }
    return { dir, name };
  }

  /** Puts a file, as another app would. Each put gets a new modified time. */
  put(path: string, data: Blob | string, lastModified = ++this.shared.clock): void {
    const { dir, name } = this.parent(path, true);
    const blob = data instanceof Blob ? data : new Blob([data]);
    dir!.files.set(name, new File([blob], name, { type: blob.type, lastModified }));
  }

  get(path: string): File | undefined {
    const { dir, name } = this.parent(path, false);
    return dir?.files.get(name);
  }

  async text(path: string): Promise<string | undefined> {
    return this.get(path)?.text();
  }

  async json(path: string): Promise<any> {
    const text = await this.text(path);
    return text === undefined ? undefined : JSON.parse(text);
  }

  delete(path: string): void {
    const { dir, name } = this.parent(path, false);
    dir?.files.delete(name);
    dir?.directories.delete(name);
  }

  /** Moves a file, keeping its bytes and modified time (like a rename in Finder). */
  move(from: string, to: string): void {
    const file = this.get(from);
    if (!file) throw new Error(`no file ${from}`);
    this.delete(from);
    this.put(to, file, file.lastModified);
  }

  /** Every file path, sorted. */
  paths(): string[] {
    const out: string[] = [];
    const visit = (dir: MemoryDirectory) => {
      for (const name of dir.files.keys()) out.push(dir.childPath(name));
      for (const child of dir.directories.values()) visit(child);
    };
    visit(this);
    return out.sort();
  }
}

/**
 * Fake image bytes for the injected decoder: `img:<w>x<h>:<anything>`.
 * Anything else doesn't decode.
 */
export function imageBytes(width = 100, height = 80, salt = 'a', type = 'image/png'): Blob {
  return new Blob([`img:${width}x${height}:${salt}`], { type });
}

/** Fake video bytes for the injected decoder: `vid:<w>x<h>:<seconds>:<anything>`. */
export function videoBytes(width = 1280, height = 720, duration = 4, salt = 'a', type = 'video/mp4'): Blob {
  return new Blob([`vid:${width}x${height}:${duration}:${salt}`], { type });
}

/** Decodes `imageBytes` and `videoBytes`; throws for anything else, like createImageBitmap on a broken file. */
export async function fakeDecode(blob: Blob): Promise<{ width: number; height: number; duration?: number }> {
  const text = await blob.text();
  const video = /^vid:(\d+)x(\d+):([\d.]+):/.exec(text);
  if (video) return { width: Number(video[1]), height: Number(video[2]), duration: Number(video[3]) };
  const match = /^img:(\d+)x(\d+):/.exec(text);
  if (!match) throw new DOMException('Undecodable', 'InvalidStateError');
  return { width: Number(match[1]), height: Number(match[2]) };
}

/** `thumb:<w>x<h>` for an image's display copy, `poster:<w>x<h>` for a video's. */
export async function fakeDisplayCopy(_blob: Blob, width: number, height: number, type = ''): Promise<Blob> {
  return new Blob([`${type.startsWith('video/') ? 'poster' : 'thumb'}:${width}x${height}`], { type: 'image/webp' });
}

export function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: '0193f2a0-0000-7000-8000-000000000001',
    kind: 'element',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    note: 'A note',
    media: { path: 'Clips/2026-11-03 Pricing.png', sha256: 'a'.repeat(64), size: 10, width: 100, height: 80 },
    source: { url: 'https://linear.app/pricing', title: 'Pricing', domain: 'linear.app' },
    content: '',
    ...overrides,
  };
}

/** An outbox entry whose clip describes `image` truthfully, to be written at `path`. */
export async function outboxEntry(
  overrides: Partial<Omit<Clip, 'media'>> & { path?: string } = {},
  image = imageBytes(100, 80, overrides.id ?? 'x'),
  extra: Partial<OutboxEntry> = {},
): Promise<OutboxEntry> {
  const { sha256 } = await import('../shared/sha256');
  const decoded = await fakeDecode(image);
  const { path = 'Clips/2026-11-03 Pricing.png', ...rest } = overrides;
  const c = clip({ ...rest, media: { path, sha256: await sha256(image), size: image.size, ...decoded } });
  return { id: c.id, clip: c, media: image, queuedAt: c.createdAt, ...extra };
}
