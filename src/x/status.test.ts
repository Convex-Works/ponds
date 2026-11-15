import { describe, expect, it } from 'vitest';
import type { XSync } from '../shared/messages';
import { clippedStatus, syncStatus } from './status';

const sync = (patch: Partial<XSync>): XSync => ({ state: 'running', read: 0, saved: 0, failed: 0, ...patch });

describe('syncStatus', () => {
  it('shows work while nothing new is being added', () => {
    expect(syncStatus(sync({ read: 1200 })).detail).toBe('1,200 posts read · 0 clips added');
  });

  it('says a sync waits for its tab', () => {
    expect(syncStatus(sync({ paused: true, read: 40, saved: 1 }))).toEqual({
      title: 'Sync paused',
      detail: 'Go back to the X tab to carry on. 1 clip added',
    });
  });

  it('counts what could not be saved once it has ended', () => {
    expect(syncStatus(sync({ state: 'done', saved: 2, failed: 1 }))).toEqual({
      title: 'X bookmarks synced',
      detail: '2 clips added · 1 clip couldn’t be saved',
    });
  });

  it('says why a sync failed', () => {
    expect(syncStatus(sync({ state: 'failed', saved: 3, error: 'X’s rate limit was reached.' }))).toEqual({
      title: 'Sync didn’t finish',
      detail: 'X’s rate limit was reached. 3 clips added',
      tone: 'danger',
    });
  });
});

describe('clippedStatus', () => {
  it('confirms a clip, with the post as the detail', () => {
    expect(clippedStatus({ saved: 1, failed: 0 }, 'A tide pool')).toEqual({ title: 'Clipped to Ponds', detail: 'A tide pool' });
    expect(clippedStatus({ saved: 3, failed: 0 }, 'A tide pool').title).toBe('3 clips added');
  });

  it('says when a saved video is long', () => {
    expect(clippedStatus({ saved: 1, failed: 0, longestVideo: 10 }, 'A tide pool').detail).toBe('A tide pool');
    expect(clippedStatus({ saved: 2, failed: 0, longestVideo: 135.4 }, 'A tide pool').detail).toBe('A 2:15 video takes room in your library folder.');
  });

  it('says when part of a post could not be saved', () => {
    expect(clippedStatus({ saved: 1, failed: 1 }, 'A tide pool').detail).toBe('1 clip couldn’t be saved');
  });

  it('tells an existing clip from a failure', () => {
    expect(clippedStatus({ saved: 0, failed: 0 }, 'A tide pool').title).toBe('Already in your library');
    expect(clippedStatus({ saved: 0, failed: 1 }, 'A tide pool')).toEqual({
      title: 'Couldn’t clip this post',
      detail: 'Sync your X bookmarks to pick it up.',
      tone: 'danger',
    });
  });
});
