// The library's state: every live item, every vector, search, model status.
// Loaded once, then patched from `event/items` so new captures appear at the
// top and deletions disappear without a reload.

import { allVectors, deleteItem, getItem, getVectors, listItems, updateItem } from '../shared/db';
import { emit, on, request, type ModelStatus } from '../shared/messages';
import { search, similarTo, type Ranked } from '../shared/search';
import type { Item, ItemVectors } from '../shared/types';
import { dropImages } from './images';
import { importFiles, type Rejected } from './upload';

const SEARCH_DEBOUNCE = 150;
const EVENT_BATCH = 80;

class Library {
  /** Live items, newest first. */
  items = $state.raw<Item[]>([]);
  vectors = $state.raw<ItemVectors[]>([]);
  loaded = $state(false);
  loadError = $state<string | null>(null);
  model = $state.raw<ModelStatus | null>(null);

  /** Dropped files still being stored (phase 1 of an upload). */
  uploading = $state(0);
  /** Files from the last drop that weren't added. */
  rejected = $state.raw<Rejected[]>([]);

  /** What is typed in the search field. */
  query = $state('');
  /** Ranked results for `query`, or null while there is no (settled) query. */
  results = $state.raw<Item[] | null>(null);
  /** The query `results` answer, which lags `query` by the debounce. */
  resultsFor = $state('');

  byId = $derived(new Map(this.items.map((item) => [item.id, item])));
  vectorsById = $derived(new Map(this.vectors.map((v) => [v.id, v])));

  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  #searchSeq = 0;
  /** The meaning vector of the last query, kept to re-rank when items change. */
  #queryVector: { text: string; vector: number[] } | null = null;
  #pending = new Set<string>();
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #started = false;

  /** Loads everything and starts listening. Safe to call twice. */
  start(): () => void {
    if (this.#started) return () => {};
    this.#started = true;
    const offItems = on('event/items', ({ ids }) => this.#queue(ids));
    const offModel = on('event/model', ({ status }) => (this.model = status));
    void this.#load();
    request('model/status', { to: 'offscreen' }).then(
      (status) => {
        if (status && !this.model) this.model = status;
      },
      () => {},
    );
    return () => {
      offItems();
      offModel();
      this.#started = false;
    };
  }

  async #load(): Promise<void> {
    try {
      const [items, vectors] = await Promise.all([listItems(), allVectors()]);
      this.items = items;
      this.vectors = vectors;
    } catch (error) {
      console.error('[ponds] could not read the library', error);
      this.loadError = error instanceof Error ? error.message : String(error);
    }
    this.loaded = true;
  }

  // ── live updates ──

  #queue(ids: string[]): void {
    for (const id of ids) this.#pending.add(id);
    clearTimeout(this.#flushTimer);
    this.#flushTimer = setTimeout(() => void this.#flush(), EVENT_BATCH);
  }

  async #flush(): Promise<void> {
    const ids = [...this.#pending];
    this.#pending.clear();
    if (!ids.length) return;
    const fetched = await Promise.all(ids.map(async (id) => [id, await getItem(id), await getVectors(id)] as const));
    this.#patch(fetched);
  }

  #patch(changes: readonly (readonly [string, Item | undefined, ItemVectors | undefined])[]): void {
    const items = new Map(this.byId);
    const vectors = new Map(this.vectorsById);
    for (const [id, item, vector] of changes) {
      if (item) items.set(id, item);
      else {
        items.delete(id);
        dropImages(id);
      }
      if (item && vector) vectors.set(id, vector);
      else vectors.delete(id);
    }
    this.items = [...items.values()].sort((a, b) => b.createdAt - a.createdAt);
    this.vectors = [...vectors.values()];
    this.#rerank();
  }

  // ── edits ──

  async saveNote(id: string, note: string): Promise<void> {
    let changed = false;
    const updated = await updateItem(id, (item) => {
      changed = item.note !== note;
      item.note = note;
      // The meaning vector includes the note, so the item is embedded again.
      if (changed) item.embedding = { ...item.embedding, state: 'pending' };
    });
    if (updated && !updated.deletedAt) this.#patch([[id, updated, this.vectorsById.get(id)]]);
    if (changed) void request('embed/kick', { to: 'offscreen' }).catch(() => {});
  }

  /** Adds dropped image files. Each appears as soon as it is stored; embedding follows. */
  async upload(files: File[]): Promise<void> {
    this.rejected = [];
    this.uploading += files.length;
    let left = files.length;
    const done = () => {
      this.uploading -= left;
      left = 0;
    };
    try {
      const { ids, rejected } = await importFiles(files, {
        added: (item) => {
          this.uploading--;
          left--;
          this.#patch([[item.id, item, undefined]]);
        },
      });
      done();
      this.rejected = rejected;
      if (ids.length) {
        emit('event/items', { ids }); // other library tabs
        void request('embed/kick', { to: 'offscreen' }).catch(() => {});
      }
    } catch (error) {
      done();
      console.error('[ponds] upload failed', error);
      this.rejected = files.map((f) => ({ name: f.name, reason: 'couldn’t be saved' }));
    }
  }

  async remove(id: string): Promise<void> {
    await deleteItem(id);
    this.#patch([[id, undefined, undefined]]);
  }

  // ── search ──

  setQuery(text: string): void {
    this.query = text;
    clearTimeout(this.#searchTimer);
    if (!text.trim()) {
      this.#searchSeq++;
      this.results = null;
      this.resultsFor = '';
      return;
    }
    this.#searchTimer = setTimeout(() => void this.#runSearch(), SEARCH_DEBOUNCE);
  }

  clearQuery(): void {
    this.setQuery('');
  }

  async #runSearch(): Promise<void> {
    const seq = ++this.#searchSeq;
    const text = this.query.trim();
    if (!text) return;
    // Keyword ranking first, so results show at once.
    const vector = this.#queryVector?.text === text ? this.#queryVector.vector : undefined;
    this.#show(text, search(text, this.items, this.vectors, vector));
    if (vector || !this.#canEmbed()) return;
    try {
      const response = await request('embed/query', { to: 'offscreen', text });
      if (seq !== this.#searchSeq || !response || !('vector' in response)) return;
      this.#queryVector = { text, vector: response.vector };
      this.#show(text, search(text, this.items, this.vectors, response.vector));
    } catch {
      // Model not ready or offscreen unavailable: keyword results stay.
    }
  }

  /** Re-ranks the current query against changed items, without asking the model again. */
  #rerank(): void {
    const text = this.resultsFor;
    if (!text || text !== this.query.trim()) return;
    const vector = this.#queryVector?.text === text ? this.#queryVector.vector : undefined;
    this.#show(text, search(text, this.items, this.vectors, vector));
  }

  #show(text: string, ranked: Ranked[]): void {
    this.results = this.#resolve(ranked);
    this.resultsFor = text;
  }

  #canEmbed(): boolean {
    const state = this.model?.state;
    return state !== 'unsupported' && state !== 'error';
  }

  /** Ranked ids to items, dropping any that are gone. */
  #resolve(ranked: Ranked[]): Item[] {
    const out: Item[] = [];
    for (const { id } of ranked) {
      const item = this.byId.get(id);
      if (item) out.push(item);
    }
    return out;
  }

  /** Items like `id`, best first; null while its vectors don't exist yet. */
  similar(id: string, limit = 600): Item[] | null {
    const target = this.vectorsById.get(id);
    if (!target) return null;
    return this.#resolve(similarTo(target, this.vectors, limit)).filter((item) => item.id !== id);
  }
}

export const library = new Library();
