import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Button from './Button';
import Input from './Input';
import EmptyState from './EmptyState';

describe('Shared interaction foundation', () => {
  it('uses theme-aware outline buttons and exposes busy and disabled states', () => {
    const html = renderToStaticMarkup(<Button variant="outline" loading>Save</Button>);
    expect(html).toContain('border-[var(--border-strong)]');
    expect(html).toContain('text-[var(--text-primary)]');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('border-current');
  });

  it('renders an accessible named trailing action with a 44px target', () => {
    const html = renderToStaticMarkup(<Input id="password" label="Password" rightIcon={<span>eye</span>} rightIconLabel="Show password" onRightIconClick={() => {}} helperText="Use a strong password" aria-describedby="external-help" />);
    expect(html).toContain('aria-label="Show password"');
    expect(html).toContain('h-11 w-11');
    expect(html).toContain('aria-describedby="external-help password-helper"');
    expect(html).toContain('for="password"');
  });

  it('does not expose decorative trailing icons as buttons', () => {
    const html = renderToStaticMarkup(<Input rightIcon={<span>icon</span>} />);
    expect(html).not.toContain('<button');
    expect(html).toContain('aria-hidden="true"');
  });

  it('keeps empty state text theme-aware', () => {
    const html = renderToStaticMarkup(<EmptyState title="No results" description="Try another search" />);
    expect(html).toContain('text-[var(--text-primary)]');
    expect(html).toContain('text-[var(--text-secondary)]');
  });
});
