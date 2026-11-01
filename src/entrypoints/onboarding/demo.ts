// The onboarding demo's script: which phase shows when, and for how long.
// The stage (DemoStage.svelte) draws a phase; Demo.svelte plays the script.

export type Variant = 'point' | 'drag';

export type Phase =
  | 'rest' // page idle, nothing selected
  | 'key' // the shortcut is pressed
  | 'hover-text' // pointing at a paragraph
  | 'hover-image' // pointing at an image
  | 'widen' // ↑ widens to the image's card
  | 'drag-start' // pointer down at the corner of a chart
  | 'drag' // a box is drawn over the chart
  | 'click' // selection made, composer opens
  | 'typing' // a note is typed
  | 'enter' // Enter saves
  | 'saved' // toast
  | 'library'; // the item lands in the library

export interface Beat {
  phase: Phase;
  ms: number;
}

export const NOTES: Record<Variant, string> = {
  point: 'Palette for the spring issue',
  drag: 'Good way to show the drop-off',
};

const TYPE_MS = 55;

export const SCRIPTS: Record<Variant, Beat[]> = {
  point: [
    { phase: 'rest', ms: 700 },
    { phase: 'key', ms: 1000 },
    { phase: 'hover-text', ms: 900 },
    { phase: 'hover-image', ms: 1000 },
    { phase: 'widen', ms: 1100 },
    { phase: 'click', ms: 450 },
    { phase: 'typing', ms: NOTES.point.length * TYPE_MS + 450 },
    { phase: 'enter', ms: 350 },
    { phase: 'saved', ms: 1100 },
    { phase: 'library', ms: 2200 },
  ],
  drag: [
    { phase: 'rest', ms: 600 },
    { phase: 'key', ms: 1000 },
    { phase: 'drag-start', ms: 800 },
    { phase: 'drag', ms: 1100 },
    { phase: 'click', ms: 400 },
    { phase: 'typing', ms: NOTES.drag.length * TYPE_MS + 450 },
    { phase: 'enter', ms: 350 },
    { phase: 'saved', ms: 1100 },
    { phase: 'library', ms: 2200 },
  ],
};

export { TYPE_MS };

/** The step (0–3) of the four-step caption a phase belongs to; -1 for none. */
export function stepOf(phase: Phase): number {
  switch (phase) {
    case 'rest':
      return -1;
    case 'key':
      return 0;
    case 'hover-text':
    case 'hover-image':
    case 'widen':
    case 'drag-start':
    case 'drag':
      return 1;
    case 'click':
    case 'typing':
    case 'enter':
      return 2;
    case 'saved':
    case 'library':
      return 3;
  }
}
