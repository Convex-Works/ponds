import type { Item, ItemImages } from '../shared/types';

/** A file-system double with commit-on-close semantics, including injected failures. */
export class MemoryDirectory {
  kind = 'directory' as const;
  files = new Map<string, Blob>();
  directories = new Map<string, MemoryDirectory>();
  permission: PermissionState = 'granted';
  failWrite?: string;
  writes: string[] = [];
  constructor(public name = 'Ponds') {}
  async queryPermission() { return this.permission; }
  async requestPermission() { return this.permission; }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (!this.files.has(name)) {
      if (!options?.create) throw new DOMException('File missing', 'NotFoundError');
      this.files.set(name, new Blob());
    }
    return {
      kind: 'file', name,
      getFile: async () => this.files.get(name)!,
      createWritable: async () => {
        let pending = this.files.get(name)!;
        return {
          write: async (data: Blob | string) => {
            if (this.failWrite === name) throw new DOMException('Disk full', 'QuotaExceededError');
            pending = data instanceof Blob ? data : new Blob([data]);
          },
          close: async () => { this.files.set(name, pending); this.writes.push(name); },
          abort: async () => {},
        };
      },
    };
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    if (!this.directories.has(name)) {
      if (!options?.create) throw new DOMException('Directory missing', 'NotFoundError');
      this.directories.set(name, new MemoryDirectory(name));
    }
    return this.directories.get(name)!;
  }
  async *entries(): AsyncGenerator<[string, { kind: string }]> {
    for (const [name] of this.files) yield [name, { kind: 'file' }];
    for (const [name, dir] of this.directories) yield [name, dir];
  }
  async removeEntry(name: string) { this.files.delete(name); }
  get handle() { return this as unknown as FileSystemDirectoryHandle; }
}

export function item(id = 'clip-1', updatedAt = 1000): Item {
  return {
    id, schemaVersion: 1, kind: 'upload', createdAt: 1000, updatedAt, deletedAt: null,
    note: 'A note', content: '', page: { url: '', domain: '', title: 'Photo' },
    screenshot: { width: 100, height: 80, dpr: 1 }, crop: null, selection: null,
    embedding: { state: 'done', model: 'test' },
  };
}
export function images(id = 'clip-1', text = 'image-bytes'): ItemImages {
  const blob = new Blob([text], { type: 'image/png' });
  return { id, viewport: blob, crop: blob };
}
