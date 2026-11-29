// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  startStoryPlayback,
  openStoryLayer,
  closeStoryLayer,
  longPressStartStory,
  longPressEndStory,
  resetStoryPlayback,
  tapZone,
  storySwipe, storyProgress, storyAge,
} from './storyPlayback';

describe('storyPlayback state machine', () => {
  it('starts in the playing (auto-advance) state', () => {
    const s = startStoryPlayback();
    expect(s.state).toBe('playing');
    expect(s.layers.size).toBe(0);
    expect(s.longPress).toBe(false);
  });

  it('pauses to interaction when an overlay opens and resumes when it closes', () => {
    let s = startStoryPlayback();
    s = openStoryLayer(s, 'comments');
    expect(s.state).toBe('interaction');

    s = closeStoryLayer(s, 'comments');
    expect(s.state).toBe('playing');
    expect(s.layers.size).toBe(0);
  });

  it('stays paused while any overlay still holds the story open', () => {
    let s = startStoryPlayback();
    s = openStoryLayer(s, 'reshare');
    s = openStoryLayer(s, 'comments');
    // Closing one overlay is not enough to resume.
    s = closeStoryLayer(s, 'reshare');
    expect(s.state).toBe('interaction');
    // Closing the last overlay resumes.
    s = closeStoryLayer(s, 'comments');
    expect(s.state).toBe('playing');
  });

  it('long-press pauses and release resumes from the same point', () => {
    let s = startStoryPlayback();
    s = longPressStartStory(s);
    expect(s.state).toBe('paused');

    s = longPressEndStory(s);
    expect(s.state).toBe('playing');
    expect(s.longPress).toBe(false);
  });

  it('a long-press release does not resume while an overlay is open', () => {
    let s = startStoryPlayback();
    s = openStoryLayer(s, 'comments');
    s = longPressStartStory(s);
    // Even though the user released, the comments overlay still holds it paused.
    s = longPressEndStory(s);
    expect(s.longPress).toBe(false);
    expect(s.state).toBe('interaction');
  });

  it('navigation resets every overlay and hold', () => {
    let s = startStoryPlayback();
    s = openStoryLayer(s, 'delete');
    s = longPressStartStory(s);
    s = resetStoryPlayback();
    expect(s.state).toBe('playing');
    expect(s.layers.size).toBe(0);
    expect(s.longPress).toBe(false);
  });

  it('tap zone maps the left half to previous and right half to next', () => {
    const width = 400;
    expect(tapZone(width, 0)).toBe('previous');
    expect(tapZone(width, 199)).toBe('previous');
    expect(tapZone(width, 200)).toBe('next');
    expect(tapZone(width, 399)).toBe('next');
  });
});

describe('status refinements', () => {
  it('distinguishes deliberate swipes from taps and diagonal movement', () => {
    expect(storySwipe(-90, 8)).toBe('next-user');
    expect(storySwipe(90, -8)).toBe('previous-user');
    expect(storySwipe(5, 100)).toBe('close');
    expect(storySwipe(80, 80)).toBeNull();
    expect(storySwipe(10, 10)).toBeNull();
  });
  it('clamps media progress and handles unavailable duration', () => {
    expect(storyProgress(5, 20)).toBe(.25);
    expect(storyProgress(30, 20)).toBe(1);
    expect(storyProgress(-1, 20)).toBe(0);
    expect(storyProgress(5, Infinity)).toBe(0);
    expect(storyProgress(5, 0)).toBe(0);
  });
  it('uses publication age, not a fabricated timestamp', () => {
    const time = '2026-11-29T12:00:00Z';
    const now = Date.parse(time);
    expect(storyAge(time, now)).toBe('Just now');
    expect(storyAge(time, now + 60000)).toBe('1 minute ago');
    expect(storyAge(time, now + 12 * 3600000)).toBe('12 hours ago');
    expect(storyAge(undefined, now)).toBeNull();
    expect(storyAge('invalid', now)).toBeNull();
  });
});
