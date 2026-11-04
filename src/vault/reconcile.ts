// Pairs the image files a scan found with the clip records that point at
// them (docs/vault.md, "How a record finds its image"). Pure: the scan does
// the reading and writing.

export interface ScannedImage {
  path: string;
  sha256: string;
}

export interface RecordRef {
  id: string;
  path: string;
  sha256: string;
}

export interface ReconcilePlan {
  /** Same path, same hash. */
  unchanged: string[];
  /** Same hash at a new path: the file was renamed or moved. */
  moved: { id: string; path: string }[];
  /** Same path, new hash: the file was edited. */
  edited: { id: string; sha256: string }[];
  /** Files no record claims, sorted by path: new clips. */
  created: ScannedImage[];
  /** Records whose file is gone: hidden, record kept. */
  missing: string[];
}

const byPath = <T extends { path: string }>(a: T, b: T) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const byPathThenId = (a: RecordRef, b: RecordRef) => byPath(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Hash matches are tried before path matches, so two files that swapped
 * names keep their records (and notes) rather than both counting as edited.
 * Every tie is broken by sorted path (then id), so the result never depends
 * on the order the folder was listed in.
 */
export function reconcile(files: ScannedImage[], records: RecordRef[]): ReconcilePlan {
  const plan: ReconcilePlan = { unchanged: [], moved: [], edited: [], created: [], missing: [] };
  const fileAt = new Map(files.map((file) => [file.path, file]));
  const claimed = new Set<string>();
  let open = [...records].sort(byPathThenId);

  // 1. Same path and hash.
  open = open.filter((record) => {
    const file = fileAt.get(record.path);
    if (!file || claimed.has(file.path) || file.sha256 !== record.sha256) return true;
    claimed.add(file.path);
    plan.unchanged.push(record.id);
    return false;
  });

  // 2. Same hash elsewhere: pair the n-th record with the n-th unclaimed file, by path.
  const freeByHash = new Map<string, ScannedImage[]>();
  for (const file of [...files].sort(byPath)) {
    if (claimed.has(file.path)) continue;
    const list = freeByHash.get(file.sha256) ?? [];
    list.push(file);
    freeByHash.set(file.sha256, list);
  }
  open = open.filter((record) => {
    const file = freeByHash.get(record.sha256)?.shift();
    if (!file) return true;
    claimed.add(file.path);
    plan.moved.push({ id: record.id, path: file.path });
    return false;
  });

  // 3. Same path, other bytes.
  open = open.filter((record) => {
    const file = fileAt.get(record.path);
    if (!file || claimed.has(file.path)) return true;
    claimed.add(file.path);
    plan.edited.push({ id: record.id, sha256: file.sha256 });
    return false;
  });

  // 4. and 5.
  plan.created = files.filter((file) => !claimed.has(file.path)).sort(byPath);
  plan.missing = open.map((record) => record.id);
  return plan;
}

/**
 * `reconcile` while some files present in the folder haven't been hashed yet
 * (`pending` paths), so a scan can show what it already knows. Returns only
 * the decisions no pending hash can change:
 *
 * - records at a pending path wait (their file may turn out unchanged);
 * - unchanged records are final;
 * - moves are final unless a pending path sorts first (it may be a copy
 *   that pairing by sorted path would pick) or a waiting record has the
 *   same hash (if its own file turns out changed, it may claim the copy first);
 * - edits and missing records wait: a pending file may hold the record's
 *   bytes, and hash matches come before path matches;
 * - new clips wait while a waiting record has their hash.
 *
 * Call again with what's left as hashes come in: the decisions add up to
 * exactly what `reconcile` would decide with every hash known. Hashing in
 * path order means moves never have to wait.
 */
export function settle(files: ScannedImage[], records: RecordRef[], pending: ReadonlySet<string>): ReconcilePlan {
  const waiting = records.filter((record) => pending.has(record.path));
  const plan = reconcile(files, records.filter((record) => !pending.has(record.path)));
  if (pending.size === 0) return plan;
  const first = [...pending].sort()[0]!;
  const wanted = new Set(waiting.map((record) => record.sha256));
  const hashOf = new Map(records.map((record) => [record.id, record.sha256]));
  return {
    unchanged: plan.unchanged,
    moved: plan.moved.filter((move) => move.path < first && !wanted.has(hashOf.get(move.id)!)),
    edited: [],
    created: plan.created.filter((file) => !wanted.has(file.sha256)),
    missing: [],
  };
}
