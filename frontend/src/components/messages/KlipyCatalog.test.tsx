import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { KlipyUnavailable } from './KlipyCatalog';

describe('KLIPY catalog availability', () => {
  const render = (state: 'disabled' | 'error') => renderToStaticMarkup(
    <KlipyUnavailable state={state} onRetry={() => {}} onUseLocal={() => {}}/>
  );

  it('explains missing configuration rather than claiming an outage or offering a futile retry', () => {
    const html = render('disabled');
    expect(html).toContain('KLIPY is not enabled yet.');
    expect(html).toContain('Browse VANTA packs');
    expect(html).not.toContain('Retry');
  });

  it('offers recovery from a transient failure without hiding existing VANTA packs', () => {
    const html = render('error');
    expect(html).toContain('KLIPY could not load.');
    expect(html).toContain('Retry');
    expect(html).toContain('Browse VANTA packs');
  });
});
