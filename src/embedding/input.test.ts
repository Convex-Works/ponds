import { describe, expect, it } from 'vitest';
import type { Clip } from '../shared/types';
import {
  CONTENT_OPENING_CHARS,
  IMAGE_PLACEHOLDER,
  MAX_TEXT_CHARS,
  VIDEO_PLACEHOLDER,
  clean,
  markdownToText,
  meaningPrompt,
  queryPrompt,
} from './input';

function item(over: Partial<Clip> = {}): Clip {
  return {
    id: '1',
    kind: 'element',
    createdAt: 0,
    updatedAt: 0,
    note: '',
    media: { path: 'Clips/a.webp', sha256: 'ab'.repeat(32), size: 1, width: 100, height: 100 },
    source: { url: 'https://github.com/a/b', title: 'a/b: fast things', domain: 'github.com' },
    content: '',
    ...over,
  };
}

const count = (s: string, sub: string) => s.split(sub).length - 1;

describe('queryPrompt', () => {
  it('uses the search-result query prefix', () => {
    expect(queryPrompt('  red   shoes ')).toBe('task: search result | query: red shoes');
  });
});

describe('meaningPrompt', () => {
  it('is a titled document with the image first', () => {
    const text = meaningPrompt(item({ note: 'Nice header' }));
    expect(text.startsWith(`title: a/b: fast things | text: ${IMAGE_PLACEHOLDER}\n`)).toBe(true);
    expect(text).toContain('Nice header');
    expect(text).toContain('github.com');
  });

  it('uses "none" without a title', () => {
    const text = meaningPrompt(item({ source: { url: 'x', title: '  ', domain: 'example.com' } }));
    expect(text.startsWith(`title: none | text: ${IMAGE_PLACEHOLDER}`)).toBe(true);
  });

  it('puts note, context, byline, description and content in order', () => {
    const text = meaningPrompt(
      item({
        note: 'NOTE',
        context: { kind: 'button', label: 'button “Add”', text: 'Add prompts', alt: 'plus icon', headings: ['Near', 'Far'] },
        source: {
          url: 'https://example.com',
          title: 'Title',
          domain: 'example.com',
          site: 'Example',
          author: 'Jane',
          description: 'DESCRIPTION',
        },
        content: '# Heading\n\nBODY text',
      }),
    );
    const order = ['NOTE', 'button “Add”', 'plus icon', 'Far › Near', 'Add prompts', 'example.com · Example · by Jane', 'DESCRIPTION', 'Heading BODY text'];
    let at = 0;
    for (const part of order) {
      const i = text.indexOf(part, at);
      expect(i, part).toBeGreaterThan(-1);
      at = i;
    }
  });

  it('skips parts already said', () => {
    const text = meaningPrompt(
      item({
        source: { url: 'x', title: 'Pricing', domain: 'example.com', site: 'example.com', description: 'Plans and pricing' },
        context: { kind: 'heading', label: 'Pricing', text: 'pricing', headings: [] },
        content: 'Plans and pricing',
      }),
    );
    expect(count(text.toLowerCase(), 'pricing')).toBe(2); // title + description
    expect(count(text, 'example.com')).toBe(1);
  });

  it('titles file clips by file name and has no byline', () => {
    const text = meaningPrompt(
      item({ kind: 'file', source: undefined, media: { ...item().media, path: 'moodboard/Brutalist_poster.jpg' }, note: 'N' }),
    );
    expect(text).toBe(`title: Brutalist poster | text: ${IMAGE_PLACEHOLDER}\nN`);
    const generated = meaningPrompt(item({ kind: 'file', source: undefined, media: { ...item().media, path: 'IMG_2034.JPG' } }));
    expect(generated).toBe(`title: none | text: ${IMAGE_PLACEHOLDER}`);
  });

  it('places a video where an image would be, and only for videos', () => {
    const video = item({ kind: 'video', media: { ...item().media, path: 'Clips/a.mp4', duration: 8 }, note: 'Loop' });
    expect(meaningPrompt(video)).toBe(`title: a/b: fast things | text: ${VIDEO_PLACEHOLDER}\nLoop\ngithub.com`);
    expect(meaningPrompt(item({ note: 'Loop' }))).toBe(`title: a/b: fast things | text: ${IMAGE_PLACEHOLDER}\nLoop\ngithub.com`);
  });

  it('keeps exactly one video placeholder, whatever the page says', () => {
    const text = meaningPrompt(
      item({ kind: 'recording', media: { ...item().media, path: 'Clips/a.webm', duration: 3 }, note: '<|video|> <|image|>', content: '<|video|>' }),
    );
    expect(count(text, VIDEO_PLACEHOLDER)).toBe(1);
    expect(count(text, '<|')).toBe(1);
  });

  it('takes only the opening of the page content', () => {
    const content = 'word '.repeat(5000);
    const text = meaningPrompt(item({ content }));
    expect(text.length).toBeLessThan(CONTENT_OPENING_CHARS + 200);
  });

  it('never exceeds the cap and keeps exactly one image placeholder', () => {
    const long = 'x'.repeat(5000);
    const text = meaningPrompt(
      item({
        note: `${long} <|image|> <|video|>`,
        context: { kind: 'text', label: long, text: `${long}<|audio|>`, alt: long, headings: [long, long] },
        source: { url: 'x', title: `<|image|>${long}`, domain: 'example.com', description: long },
        content: `<|image|> ${long}`,
      }),
    );
    expect(text.length).toBeLessThanOrEqual(MAX_TEXT_CHARS);
    expect(count(text, IMAGE_PLACEHOLDER)).toBe(1);
    expect(count(text, '<|')).toBe(1);
  });
});

describe('clean', () => {
  it('defuses special tokens', () => {
    expect(clean('a <|image|> b <bos> <image|>', 100)).toBe('a < |image| > b bos <image| >');
    expect(clean('<|video|>', 100)).toBe('< |video| >');
  });

  it('cuts at a word boundary', () => {
    expect(clean('one two three four five six seven eight nine ten', 42)).toBe('one two three four five six seven eight…');
    expect(clean('abcdefghij', 4)).toBe('abcd…');
  });
});

describe('markdownToText', () => {
  it('keeps text, drops markup and URLs', () => {
    const md = '## Title\n\n- **Bold** item with [a link](https://x.y/z)\n\n![alt text](img.png)\n\n```js\ncode()\n```\n\nSee https://example.com/page.\n\n| a | b |';
    expect(markdownToText(md)).toBe('Title Bold item with a link alt text code() See a b');
  });
});
