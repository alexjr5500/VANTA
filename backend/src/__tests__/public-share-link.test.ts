import { publicShareLink } from '../utils/public-share-link';

describe('public share links', () => {
  const oldOrigin = process.env.APP_PUBLIC_URL;
  beforeEach(() => { process.env.APP_PUBLIC_URL = 'https://vanta-nu.vercel.app'; });
  afterEach(() => {
    if (oldOrigin === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = oldOrigin;
  });
  it('generates a profile QR and link with the canonical Vercel origin', async () => {
    const data = await publicShareLink('profile', 'preview');
    expect(data.shareUrl).toBe('https://vanta-nu.vercel.app/profile/preview');
    expect(data.qrCode).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  });
  it('uses the same canonical origin for a community link and encodes the identifier', async () => {
    const data = await publicShareLink('communities', 'id/with?characters');
    expect(data.shareUrl).toBe('https://vanta-nu.vercel.app/communities/id%2Fwith%3Fcharacters');
    expect(data.qrCode).toMatch(/^data:image\/png;base64,/);
  });
});
