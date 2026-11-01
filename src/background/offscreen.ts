// The background can't message itself (runtime.sendMessage never reaches the
// sender's own context), so capture code calls these directly instead of
// going through `request()`.

/** Creates the offscreen document on demand and answers `offscreen/ensure`. */
export function setupOffscreen(): void {
  // TODO(embedding)
}

/** Makes sure the offscreen document exists. Safe to call concurrently. */
export async function ensureOffscreen(): Promise<void> {
  // TODO(embedding)
}

/** Asks the offscreen document to embed pending items. Never throws. */
export async function kickEmbedding(): Promise<void> {
  // TODO(embedding)
}
