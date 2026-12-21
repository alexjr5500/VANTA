import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import FeedPostRepostSheet from './FeedPostRepostSheet';

const actions = { close: () => {}, repost: () => {}, quote: () => {} };
describe('repost options', () => {
  it('offers Undo repost for an existing repost', () => {
    expect(renderToStaticMarkup(<FeedPostRepostSheet {...actions} isReposted/>)).toContain('Undo repost');
    expect(renderToStaticMarkup(<FeedPostRepostSheet {...actions}/>)).not.toContain('Undo repost');
  });
  it('disables repost actions while an update is pending', () => {
    expect(renderToStaticMarkup(<FeedPostRepostSheet {...actions} busy/>)).toContain('disabled=""');
  });
});
