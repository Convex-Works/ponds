import { describe, expect, it } from 'vitest';
import { reconcile, settle } from './reconcile';

const file = (path: string, sha256: string) => ({ path, sha256 });
const record = (id: string, path: string, sha256: string) => ({ id, path, sha256 });

describe('reconcile', () => {
  it('keeps records whose file is where it was', () => {
    const plan = reconcile([file('a.png', 'A'), file('b.png', 'B')], [record('1', 'a.png', 'A'), record('2', 'b.png', 'B')]);
    expect(plan).toEqual({ unchanged: ['1', '2'], moved: [], edited: [], created: [], missing: [] });
  });

  it('follows a renamed or moved file by its hash', () => {
    const plan = reconcile([file('moodboard/new name.png', 'A')], [record('1', 'a.png', 'A')]);
    expect(plan.moved).toEqual([{ id: '1', path: 'moodboard/new name.png' }]);
    expect(plan.created).toEqual([]);
    expect(plan.missing).toEqual([]);
  });

  it('treats new bytes at the same path as an edit', () => {
    const plan = reconcile([file('a.png', 'A2')], [record('1', 'a.png', 'A')]);
    expect(plan.edited).toEqual([{ id: '1', sha256: 'A2' }]);
    expect(plan.created).toEqual([]);
  });

  it('makes a new clip for an unclaimed file', () => {
    const plan = reconcile([file('b.png', 'B'), file('a.png', 'A')], []);
    expect(plan.created).toEqual([file('a.png', 'A'), file('b.png', 'B')]);
  });

  it('hides a record whose file is gone', () => {
    const plan = reconcile([], [record('1', 'a.png', 'A')]);
    expect(plan.missing).toEqual(['1']);
  });

  it('keeps notes with their images when two files swap names', () => {
    const plan = reconcile([file('a.png', 'B'), file('b.png', 'A')], [record('1', 'a.png', 'A'), record('2', 'b.png', 'B')]);
    expect(plan.moved).toEqual([{ id: '1', path: 'b.png' }, { id: '2', path: 'a.png' }]);
    expect(plan.edited).toEqual([]);
  });

  it('turns a move and an edit at once into a new clip and a hidden one', () => {
    const plan = reconcile([file('b.png', 'B')], [record('1', 'a.png', 'A')]);
    expect(plan.created).toEqual([file('b.png', 'B')]);
    expect(plan.missing).toEqual(['1']);
  });

  it('pairs duplicates by sorted path; extra copies become new clips', () => {
    const files = [file('z.png', 'A'), file('m.png', 'A'), file('c.png', 'A')];
    const plan = reconcile(files, [record('1', 'gone.png', 'A')]);
    expect(plan.moved).toEqual([{ id: '1', path: 'c.png' }]);
    expect(plan.created).toEqual([file('m.png', 'A'), file('z.png', 'A')]);
  });

  it('keeps the copy at the record’s own path and adds the others', () => {
    const plan = reconcile([file('b copy.png', 'A'), file('b.png', 'A')], [record('1', 'b.png', 'A')]);
    expect(plan.unchanged).toEqual(['1']);
    expect(plan.created).toEqual([file('b copy.png', 'A')]);
  });

  it('pairs several records sharing a hash with copies in path order', () => {
    const plan = reconcile(
      [file('x/2.png', 'A'), file('x/1.png', 'A')],
      [record('r2', 'old/2.png', 'A'), record('r1', 'old/1.png', 'A')],
    );
    expect(plan.moved).toEqual([{ id: 'r1', path: 'x/1.png' }, { id: 'r2', path: 'x/2.png' }]);
  });

  it('prefers a moved copy over an edit when both could explain it', () => {
    // a.png was edited and an old copy of it sits elsewhere: the record follows its bytes.
    const plan = reconcile([file('a.png', 'A2'), file('copy.png', 'A')], [record('1', 'a.png', 'A')]);
    expect(plan.moved).toEqual([{ id: '1', path: 'copy.png' }]);
    expect(plan.created).toEqual([file('a.png', 'A2')]);
  });

  it('lets only one of two records claim the same file', () => {
    const plan = reconcile([file('a.png', 'A')], [record('2', 'a.png', 'A'), record('1', 'a.png', 'A')]);
    expect(plan.unchanged).toEqual(['1']);
    expect(plan.missing).toEqual(['2']);
  });

  it('does not depend on input order', () => {
    const files = [file('a.png', 'B'), file('b.png', 'A'), file('c.png', 'A'), file('d.png', 'D')];
    const records = [record('1', 'a.png', 'A'), record('2', 'b.png', 'B'), record('3', 'x.png', 'A'), record('4', 'd.png', 'E')];
    expect(reconcile([...files].reverse(), [...records].reverse())).toEqual(reconcile(files, records));
  });
});

describe('settle (some hashes not known yet)', () => {
  const none = new Set<string>();

  it('is reconcile when nothing is pending', () => {
    const files = [file('a.png', 'B'), file('n.png', 'N')];
    const records = [record('1', 'a.png', 'A'), record('2', 'gone.png', 'G')];
    expect(settle(files, records, none)).toEqual(reconcile(files, records));
  });

  it('holds a move back while a waiting record with the same hash could claim the file', () => {
    // W's own file was touched (pending); if it changed, W sorts first and takes the copy.
    const records = [record('W', 'M/w.png', 'H'), record('R', 'Z/r.png', 'H')];
    const files = [file('A/x.png', 'H')];
    expect(settle(files, records, new Set(['M/w.png'])).moved).toEqual([]);
    expect(reconcile([...files, file('M/w.png', 'W2')], records).moved).toEqual([{ id: 'W', path: 'A/x.png' }]);
  });

  it('settles unchanged and moved records at once', () => {
    const plan = settle([file('a.png', 'A'), file('moved.png', 'M')], [record('1', 'a.png', 'A'), record('2', 'old.png', 'M')], new Set(['x.png']));
    expect(plan.unchanged).toEqual(['1']);
    expect(plan.moved).toEqual([{ id: '2', path: 'moved.png' }]);
  });

  it('leaves records at a pending path alone: their file may be unchanged', () => {
    const plan = settle([file('copy.png', 'A')], [record('1', 'a.png', 'A')], new Set(['a.png']));
    expect(plan).toEqual({ unchanged: [], moved: [], edited: [], created: [], missing: [] });
  });

  it('waits with edits: a pending file may hold the record’s bytes', () => {
    const plan = settle([file('a.png', 'A2')], [record('1', 'a.png', 'A')], new Set(['elsewhere.png']));
    expect(plan.edited).toEqual([]);
    expect(plan.created).toEqual([]); // the file stays claimed by the waiting edit
  });

  it('waits before hiding a record whose file isn’t found yet', () => {
    expect(settle([], [record('1', 'gone.png', 'A')], new Set(['maybe.png'])).missing).toEqual([]);
  });

  it('waits with new clips a waiting record could still claim', () => {
    const plan = settle([file('copy.png', 'A'), file('new.png', 'N')], [record('1', 'a.png', 'A')], new Set(['a.png']));
    expect(plan.created).toEqual([file('new.png', 'N')]);
  });

  it('adds up to reconcile’s result, whatever order hashes arrive in', () => {
    // A swap, a move, an edit, a move+edit, duplicates, and a new file.
    const all = [
      file('a.png', 'B'), file('b.png', 'A'), file('m/c.png', 'C'), file('c copy.png', 'C'), file('z/c.png', 'C'),
      file('d.png', 'D2'), file('e2.png', 'E2'), file('n.png', 'N'),
    ];
    const records = [
      record('1', 'a.png', 'A'), record('2', 'b.png', 'B'), record('3', 'c.png', 'C'), record('6', 'old c.png', 'C'),
      record('4', 'd.png', 'D'), record('5', 'e.png', 'E'),
    ];
    const sorted = <T>(list: T[]) => [...list].sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
    const whole = reconcile(all, records);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    for (let round = 0; round < 50; round++) {
      const order = [...all].sort(() => random() - 0.5);
      const done = { unchanged: [] as string[], moved: [] as unknown[], edited: [] as unknown[], created: [] as unknown[], missing: [] as string[] };
      let known: typeof all = [];
      let open = records;
      const pending = new Set(all.map((f) => f.path));
      for (const next of order) {
        pending.delete(next.path);
        known.push(next);
        const plan = settle(known, open, pending);
        const pathOf = (id: string) => records.find((r) => r.id === id)!.path;
        const claimed = new Set([
          ...plan.moved.map((m) => m.path), ...plan.created.map((c) => c.path),
          ...plan.unchanged.map(pathOf), ...plan.edited.map((e) => pathOf(e.id)),
        ]);
        const resolved = new Set([...plan.unchanged, ...plan.moved.map((m) => m.id), ...plan.edited.map((e) => e.id), ...plan.missing]);
        known = known.filter((f) => !claimed.has(f.path));
        open = open.filter((r) => !resolved.has(r.id));
        for (const key of Object.keys(done) as (keyof typeof done)[]) (done[key] as unknown[]).push(...plan[key]);
      }
      for (const key of Object.keys(done) as (keyof typeof done)[]) {
        expect(sorted(done[key] as unknown[]), `${key}, order ${order.map((f) => f.path)}`).toEqual(sorted(whole[key] as unknown[]));
      }
    }
  });
});
