import { describe, expect, it } from 'vitest';
import type { Clip } from '../shared/types';
import { contentDigest, fingerprint, fnv1a, sameContent } from './fingerprint';

function clip(over: Partial<Clip> = {}): Clip {
  return {
    id: '1',
    kind: 'element',
    createdAt: 0,
    updatedAt: 0,
    note: 'note',
    image: { path: 'Clips/a.webp', sha256: 'ab'.repeat(32), size: 1, width: 100, height: 100 },
    source: { url: 'https://example.com/a', title: 'Title', domain: 'example.com' },
    content: 'Some page text',
    ...over,
  };
}

describe('fnv1a', () => {
  it('is the standard 32-bit FNV-1a, as 8 hex digits', () => {
    expect(fnv1a('')).toBe('811c9dc5');
    expect(fnv1a('a')).toBe('e40c292c');
    expect(fnv1a('foobar')).toBe('bf9cf968');
  });
});

describe('fingerprint', () => {
  const base = fingerprint('model@1#fp16', clip());

  it('is the model key, the image hash and a hash of the prompt', () => {
    expect(base).toMatch(/^model@1#fp16\|(ab){32}\|[0-9a-f]{8}$/);
    expect(fingerprint('model@1#fp16', clip())).toBe(base);
  });

  it('ignores what the model never sees', () => {
    expect(fingerprint('model@1#fp16', clip({ updatedAt: 5, createdAt: 3, id: '2' }))).toBe(base);
    expect(fingerprint('model@1#fp16', clip({ image: { ...clip().image, size: 9, width: 1, height: 1 } }))).toBe(base);
    // Element clips are titled by their page, so moving the file changes nothing.
    expect(fingerprint('model@1#fp16', clip({ image: { ...clip().image, path: 'elsewhere/b.webp' } }))).toBe(base);
  });

  it('changes with the model, image, note, title and content', () => {
    const changed = [
      fingerprint('model@1#q4', clip()),
      fingerprint('model@1#fp16', clip({ image: { ...clip().image, sha256: 'cd'.repeat(32) } })),
      fingerprint('model@1#fp16', clip({ note: 'other note' })),
      fingerprint('model@1#fp16', clip({ source: { ...clip().source!, title: 'Other' } })),
      fingerprint('model@1#fp16', clip({ content: 'Other page text' })),
    ];
    for (const print of changed) expect(print).not.toBe(base);
  });

  it('changes when a file clip is renamed (its title)', () => {
    const file = (path: string) => clip({ kind: 'file', source: undefined, image: { ...clip().image, path } });
    expect(fingerprint('m', file('a/Poster.jpg'))).not.toBe(fingerprint('m', file('a/Flyer.jpg')));
    expect(fingerprint('m', file('a/Poster.jpg'))).toBe(fingerprint('m', file('b/Poster.jpg')));
  });
});

describe('sameContent', () => {
  it('matches a fingerprint from any model for an unchanged clip', () => {
    expect(sameContent(fingerprint('old|model', clip()), clip())).toBe(true);
    expect(sameContent(fingerprint('new', clip()), clip())).toBe(true);
    expect(sameContent(fingerprint('new', clip()), clip({ note: 'edited' }))).toBe(false);
    expect(fingerprint('m', clip()).endsWith(contentDigest(clip()))).toBe(true);
  });
});
