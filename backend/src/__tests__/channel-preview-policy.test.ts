import { validatedChannelPreview } from '../services/chat.service';

describe('channel link preview policy', () => {
  test.each(['above-large', 'above-small', 'below-large', 'below-small', 'off', undefined, null, 'invalid'])('suppresses %s with attachments', mode => {
    expect(validatedChannelPreview(mode, 1)).toBe('off');
    expect(validatedChannelPreview(mode, 3)).toBe('off');
  });
  test.each(['above-large', 'above-small', 'below-large', 'below-small', 'off'])('preserves %s without attachments', mode => {
    expect(validatedChannelPreview(mode, 0)).toBe(mode);
  });
  test('preserves default and rejects invalid modes for text-only posts', () => {
    expect(validatedChannelPreview(undefined, 0)).toBeNull();
    expect(validatedChannelPreview('invalid', 0)).toBeNull();
  });
});
