import { beforeEach, describe, expect, it, vi } from 'vitest';
import { modelKey } from '../shared/model';
import type { Clip, ClipVectors, IndexEntry } from '../shared/types';
import { fingerprint } from './fingerprint';

// In-memory stand-ins for IndexedDB, the vault and the model.
const state = vi.hoisted(() => ({
  clips: new Map<string, Clip>(),
  index: new Map<string, IndexEntry>(),
  images: new Set<string>(),
  folder: new Map<string, ClipVectors>(),
  key: undefined as string | undefined,
  modelState: 'ready' as 'ready' | 'unavailable',
  failFor: new Set<string>(),
  embedded: [] as string[],
  onEmbed: undefined as ((clip: Clip) => void) | undefined,
  events: [] as string[],
}));

vi.mock('@/shared/db', () => ({
  listClips: async () => [...state.clips.values()].sort((a, b) => b.createdAt - a.createdAt),
  getClip: async (id: string) => state.clips.get(id),
  allIndexEntries: async () => [...state.index.values()],
  putIndexEntry: async (entry: IndexEntry) => void state.index.set(entry.id, entry),
}));
vi.mock('@/shared/messages', () => ({
  emit: (_type: string, payload: { ids: string[] }) => state.events.push(...payload.ids),
}));
vi.mock('@/vault/read', () => ({
  clipMediaBlob: async (clip: Clip) => (state.images.has(clip.id) ? new Blob(['x']) : undefined),
  clipVectors: async (clip: Clip) => state.folder.get(clip.id),
}));
vi.mock('./model', () => {
  class ModelUnavailable extends Error {}
  return {
    ModelUnavailable,
    currentModelKey: () => state.key,
    embedItem: async (clip: Clip) => {
      if (state.modelState === 'unavailable') throw new ModelUnavailable('no GPU');
      state.key = 'model';
      state.embedded.push(clip.id);
      state.onEmbed?.(clip);
      if (state.failFor.has(clip.id)) throw new Error('bad image');
      return { key: 'model', visual: new Float32Array(1), meaning: new Float32Array(1) };
    },
  };
});

const { kickQueue, onProgress } = await import('./queue');

function clip(id: string, createdAt: number, over: Partial<Clip> = {}): Clip {
  return {
    id,
    kind: 'element',
    createdAt,
    updatedAt: createdAt,
    note: '',
    media: { path: `Clips/${id}.webp`, sha256: id.padEnd(64, '0'), size: 1, width: 1, height: 1 },
    source: { url: 'https://example.com', title: id, domain: 'example.com' },
    content: '',
    ...over,
  };
}

function add(...clips: Clip[]): void {
  for (const c of clips) {
    state.clips.set(c.id, c);
    state.images.add(c.id);
  }
}

/** Kicks and resolves with every progress report once the loop reports `null`. */
function run(): Promise<({ done: number; total: number } | null)[]> {
  const seen: ({ done: number; total: number } | null)[] = [];
  return new Promise((resolve) => {
    const off = onProgress((p) => {
      seen.push(p);
      if (p === null) {
        off();
        resolve(seen);
      }
    });
    kickQueue();
  });
}

/** Kicks when there is nothing to do (no progress is reported then) and lets the loop finish. */
async function idle(): Promise<void> {
  kickQueue();
  await new Promise((resolve) => setTimeout(resolve, 20));
}

beforeEach(() => {
  state.clips.clear();
  state.index.clear();
  state.images.clear();
  state.folder.clear();
  state.failFor.clear();
  state.embedded = [];
  state.events = [];
  state.key = undefined;
  state.modelState = 'ready';
  state.onEmbed = undefined;
});

describe('kickQueue', () => {
  it('indexes clips oldest first and reports progress', async () => {
    add(clip('new', 2), clip('old', 1));
    expect(await run()).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }, null]);
    expect(state.embedded).toEqual(['old', 'new']);
    expect(state.events).toEqual(['old', 'new']);
    expect(state.index.get('new')).toMatchObject({ state: 'done', fingerprint: fingerprint('model', state.clips.get('new')!) });
  });

  it('stores failures with the fingerprint and does not retry them until the clip changes', async () => {
    add(clip('a', 1));
    state.failFor.add('a');
    await run();
    expect(state.index.get('a')).toMatchObject({ state: 'failed', error: 'bad image' });

    state.embedded = [];
    await idle();
    expect(state.embedded).toEqual([]);

    state.clips.set('a', { ...state.clips.get('a')!, note: 'changed', updatedAt: 5 });
    state.failFor.clear();
    await run();
    expect(state.embedded).toEqual(['a']);
    expect(state.index.get('a')?.state).toBe('done');
  });

  it('skips clips whose image cannot be read, without failing them', async () => {
    add(clip('a', 1), clip('b', 2));
    state.images.delete('a');
    expect((await run()).at(-2)).toEqual({ done: 1, total: 2 });
    expect(state.index.has('a')).toBe(false);
    state.images.add('a');
    await run();
    expect(state.index.get('a')?.state).toBe('done');
  });

  it('drops vectors for a clip edited or deleted meanwhile, and indexes its new version', async () => {
    add(clip('a', 1), clip('gone', 2));
    state.onEmbed = (c) => {
      if (c.id === 'gone') state.clips.delete('gone');
      else if (!c.note) state.clips.set('a', { ...c, note: 'edited', updatedAt: 9 });
    };
    await run();
    expect(state.embedded).toEqual(['a', 'gone', 'a']);
    expect(state.index.has('gone')).toBe(false);
    expect(state.index.get('a')?.fingerprint).toBe(fingerprint('model', state.clips.get('a')!));
  });

  it('re-indexes clips from another model once the model is loaded', async () => {
    const a = clip('a', 1);
    const b = clip('b', 2);
    add(a, b);
    state.index.set('a', { id: 'a', fingerprint: fingerprint('old', a), state: 'failed', error: 'x' });
    state.index.set('b', { id: 'b', fingerprint: fingerprint('old', b), state: 'failed', error: 'x' });

    // Not loaded: unchanged clips aren't worth loading the model for.
    await idle();
    expect(state.embedded).toEqual([]);

    state.key = 'model';
    await run();
    expect(state.embedded).toEqual(['a', 'b']);
  });

  it('stops and leaves work pending when the model is unavailable', async () => {
    add(clip('a', 1));
    state.modelState = 'unavailable';
    expect(await run()).toEqual([{ done: 0, total: 1 }, null]);
    expect(state.index.size).toBe(0);
  });

  /** Puts vectors made by `model` in the clip's folder. */
  function inFolder(c: Clip, model: string): void {
    state.folder.set(c.id, { id: c.id, fingerprint: fingerprint(model, c), state: 'done', model, visual: new Float32Array(1), meaning: new Float32Array(1) });
  }

  it('takes vectors from the folder without the model, before anything that needs it', async () => {
    const [a, b, c] = [clip('a', 1), clip('b', 2), clip('c', 3)];
    add(a, b, c);
    inFolder(b, modelKey('fp16'));
    inFolder(c, modelKey('q4'));
    state.modelState = 'unavailable';
    expect((await run()).at(-2)).toEqual({ done: 2, total: 3 });
    expect(state.index.get('b')).toMatchObject({ state: 'done', model: modelKey('fp16'), written: true });
    expect(state.index.get('c')).toMatchObject({ state: 'done', model: modelKey('q4'), written: true });
    expect(state.index.has('a')).toBe(false);
  });

  it('takes only what the loaded model could have made', async () => {
    const [a, b] = [clip('a', 1), clip('b', 2)];
    add(a, b);
    inFolder(a, 'another model');
    inFolder(b, 'model');
    state.key = 'model';
    await run();
    expect(state.embedded).toEqual(['a']);
    expect(state.index.get('a')).not.toHaveProperty('written');
    expect(state.index.get('b')).toMatchObject({ written: true });
  });

  it('ignores another model’s vectors while the model isn’t loaded', async () => {
    const a = clip('a', 1);
    add(a);
    inFolder(a, 'an older model');
    await run();
    expect(state.embedded).toEqual(['a']);
  });
});
