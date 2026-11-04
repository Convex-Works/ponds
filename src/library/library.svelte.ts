// The library's state: every live clip, every search vector, the vault's
// status, search and model status. Loaded once from the IndexedDB mirror,
// then patched from `event/clips` so new clips appear at the top and
// deletions disappear without a reload. Changes go to the offscreen
// document, the only writer of the vault.

import { allIndexEntries, getClip, getIndexEntry, listClips } from '../shared/db';
import { emit, on, request, type IndexingProgress, type ModelStatus, type VaultStatus } from '../shared/messages';
import { search, similarTo, type Ranked } from '../shared/search';
import type { Clip, ClipVectors, IndexEntry } from '../shared/types';
import { dropImages } from './images';
import { importFiles, type Rejected } from './upload';

const SEARCH_DEBOUNCE = 150;
const EVENT_BATCH = 80;

type Change = readonly [id: string, clip: Clip | undefined, entry: IndexEntry | undefined];

class Library {
  /** Live clips, newest first. */
  clips = $state.raw<Clip[]>([]);
  /** Search vectors of the clips that are indexed. */
  vectors = $state.raw<ClipVectors[]>([]);
  /** Clips that couldn't be indexed. */
  failed = $state.raw<ReadonlySet<string>>(new Set());
  loaded = $state(false);
  loadError = $state<string | null>(null);
  model = $state.raw<ModelStatus | null>(null);
  /** null until the offscreen document has answered. */
  vault = $state.raw<VaultStatus | null>(null);
  /** True once `vault` is known, or asking for it failed. */
  vaultChecked = $state(false);
  indexing = $state.raw<IndexingProgress>(null);
  /** Counts the times the folder became readable, so images that couldn't be read are tried again. */
  reconnected = $state(0);

  /** Dropped files still being read. */
  uploading = $state(0);
  /** Files from the last drop that weren't added. */
  rejected = $state.raw<Rejected[]>([]);

  /** What is typed in the search field. */
  query = $state('');
  /** Ranked results for `query`, or null while there is no (settled) query. */
  results = $state.raw<Clip[] | null>(null);
  /** The query `results` answer, which lags `query` by the debounce. */
  resultsFor = $state('');

  byId = $derived(new Map(this.clips.map((clip) => [clip.id, clip])));
  vectorsById = $derived(new Map(this.vectors.map((v) => [v.id, v])));

  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  #searchSeq = 0;
  /** The meaning vector of the last query, kept to re-rank when clips change. */
  #queryVector: { text: string; vector: number[] } | null = null;
  #pending = new Set<string>();
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #started = false;
  #heardVault = false;

  /** Loads everything and starts listening. Safe to call twice. */
  start(): () => void {
    if (this.#started) return () => {};
    this.#started = true;
    const offs = [
      on('event/clips', ({ ids }) => this.#queue(ids)),
      on('event/model', ({ status }) => (this.model = status)),
      on('event/vault', ({ status }) => {
        this.#heardVault = true;
        this.#setVault(status);
      }),
      on('event/indexing', ({ progress }) => (this.indexing = progress)),
    ];
    void this.#load();
    void this.refreshVault();
    // Opening the library is a good moment to look for changes in the folder.
    request('vault/kick', { to: 'offscreen' }).catch(() => {});
    request('model/status', { to: 'offscreen' }).then(
      (status) => {
        if (status && !this.model) this.model = status;
      },
      () => {},
    );
    return () => {
      for (const off of offs) off();
      this.#started = false;
    };
  }

  /** Asks the offscreen document for the vault's status (an event that arrives meanwhile wins). */
  async refreshVault(): Promise<void> {
    this.#heardVault = false;
    try {
      const status = await request('vault/status', { to: 'offscreen' });
      if (status && !this.#heardVault) this.#setVault(status);
    } catch (error) {
      console.warn('[ponds] no vault status', error);
    }
    this.vaultChecked = true;
  }

  #setVault(status: VaultStatus): void {
    const before = this.vault;
    this.vault = status;
    this.vaultChecked = true;
    this.indexing = status.indexing;
    if (status.state === 'ready' && before?.state !== 'ready') this.reconnected++;
    // A different folder: the mirror was rebuilt for it, so read it again.
    if (before && before.name !== status.name) void this.#load();
  }

  async #load(): Promise<void> {
    try {
      const [clips, entries] = await Promise.all([listClips(), allIndexEntries()]);
      this.clips = clips;
      this.vectors = entries.filter((e): e is ClipVectors => e.state === 'done');
      this.failed = new Set(entries.filter((e) => e.state === 'failed').map((e) => e.id));
      this.loadError = null;
    } catch (error) {
      console.error('[ponds] could not read the library', error);
      this.loadError = error instanceof Error ? error.message : String(error);
    }
    this.loaded = true;
    this.#rerank();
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
    const fetched = await Promise.all(ids.map(async (id): Promise<Change> => [id, await getClip(id), await getIndexEntry(id)]));
    this.#patch(fetched);
  }

  #patch(changes: readonly Change[]): void {
    const clips = new Map(this.byId);
    const vectors = new Map(this.vectorsById);
    const failed = new Set(this.failed);
    for (const [id, clip, entry] of changes) {
      if (clip) clips.set(id, clip);
      else {
        clips.delete(id);
        dropImages(id);
      }
      if (clip && entry?.state === 'done') vectors.set(id, entry);
      else vectors.delete(id);
      if (clip && entry?.state === 'failed') failed.add(id);
      else failed.delete(id);
    }
    this.clips = [...clips.values()].sort((a, b) => b.createdAt - a.createdAt);
    this.vectors = [...vectors.values()];
    this.failed = failed;
    this.#rerank();
  }

  // ── edits ──

  /** Shows the note at once, then has the offscreen document save it. Throws when it wasn't saved. */
  async saveNote(id: string, note: string): Promise<void> {
    const clip = this.byId.get(id);
    if (!clip || clip.note === note) return;
    this.#patch([[id, { ...clip, note }, this.vectorsById.get(id)]]);
    let saved = false;
    try {
      saved = (await request('clip/update', { to: 'offscreen', id, patch: { note } })) === true;
    } finally {
      // Whatever happened, show what is actually stored.
      if (!saved) this.#queue([id]);
    }
    if (!saved) throw new Error('The note wasn’t saved');
  }

  /** Adds dropped image files to the vault. Each appears as soon as it is queued; writing and indexing follow. */
  async upload(files: File[]): Promise<void> {
    this.rejected = [];
    this.uploading += files.length;
    let left = files.length;
    try {
      const { ids, rejected } = await importFiles(files, {
        added: (clip) => {
          this.uploading--;
          left--;
          this.#patch([[clip.id, clip, undefined]]);
        },
      });
      this.rejected = rejected;
      if (ids.length) {
        emit('event/clips', { ids }); // other library tabs
        request('vault/kick', { to: 'offscreen' }).catch(() => {});
      }
    } catch (error) {
      console.error('[ponds] upload failed', error);
      this.rejected = files.map((f) => ({ name: f.name, reason: 'couldn’t be saved' }));
    } finally {
      this.uploading -= left;
    }
  }

  /** Moves a clip to the vault's trash. Throws when it wasn't moved. */
  async remove(id: string): Promise<void> {
    const removed = (await request('clip/delete', { to: 'offscreen', id })) === true;
    if (!removed) {
      this.#queue([id]);
      throw new Error('The clip wasn’t deleted');
    }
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
    this.#show(text, search(text, this.clips, this.vectors, vector));
    if (vector || !this.#canEmbed()) return;
    try {
      const response = await request('embed/query', { to: 'offscreen', text });
      if (seq !== this.#searchSeq || !response || !('vector' in response)) return;
      this.#queryVector = { text, vector: response.vector };
      this.#show(text, search(text, this.clips, this.vectors, response.vector));
    } catch {
      // Model not ready or offscreen unavailable: keyword results stay.
    }
  }

  /** Re-ranks the current query against changed clips, without asking the model again. */
  #rerank(): void {
    const text = this.resultsFor;
    if (!text || text !== this.query.trim()) return;
    const vector = this.#queryVector?.text === text ? this.#queryVector.vector : undefined;
    this.#show(text, search(text, this.clips, this.vectors, vector));
  }

  #show(text: string, ranked: Ranked[]): void {
    this.results = this.#resolve(ranked);
    this.resultsFor = text;
  }

  #canEmbed(): boolean {
    const state = this.model?.state;
    return state !== 'unsupported' && state !== 'error';
  }

  /** Ranked ids to clips, dropping any that are gone. */
  #resolve(ranked: Ranked[]): Clip[] {
    const out: Clip[] = [];
    for (const { id } of ranked) {
      const clip = this.byId.get(id);
      if (clip) out.push(clip);
    }
    return out;
  }

  /** Clips like `id`, best first; null while it isn't indexed. */
  similar(id: string, limit = 600): Clip[] | null {
    const target = this.vectorsById.get(id);
    if (!target) return null;
    return this.#resolve(similarTo(target, this.vectors, limit)).filter((clip) => clip.id !== id);
  }
}

export const library = new Library();
