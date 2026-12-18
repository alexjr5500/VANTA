jest.mock('../services', () => ({ userService: { getPublicProfileByUsername: jest.fn() } }));
jest.mock('../services/social-events.service', () => ({ emitSocialEvent: jest.fn() }));
jest.mock('../utils/public-share-link', () => ({ publicShareLink: jest.fn() }));
import { getPublicProfileShare } from '../controllers/profile.controller';
import { userService } from '../services';
import { publicShareLink } from '../utils/public-share-link';

const profile = userService.getPublicProfileByUsername as jest.Mock;
const share = publicShareLink as jest.Mock;
function response() {
  const res = { set: jest.fn(), status: jest.fn(), json: jest.fn() };
  res.set.mockReturnValue(res);
  res.status.mockReturnValue(res);
  return res;
}

describe('profile sharing authorization', () => {
  beforeEach(() => jest.resetAllMocks());
  it('returns only QR and canonical link after the existing profile access check', async () => {
    profile.mockResolvedValue({ username: 'preview', id: 'p1' });
    share.mockResolvedValue({ shareUrl: 'https://vanta-nu.vercel.app/profile/preview', qrCode: 'data:image/png;base64,AA==' });
    const res = response();
    await getPublicProfileShare({ params: { username: 'preview' }, user: { userId: 'viewer' } } as any, res as any);
    expect(profile).toHaveBeenCalledWith('preview', 'viewer');
    expect(share).toHaveBeenCalledWith('profile', 'preview');
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.json).toHaveBeenCalledWith({ shareUrl: 'https://vanta-nu.vercel.app/profile/preview', qrCode: 'data:image/png;base64,AA==' });
  });
  it('does not generate sharing data when a profile is inaccessible', async () => {
    profile.mockRejectedValue(new Error('This profile is private'));
    const res = response();
    await getPublicProfileShare({ params: { username: 'preview' } } as any, res as any);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(share).not.toHaveBeenCalled();
  });
});
