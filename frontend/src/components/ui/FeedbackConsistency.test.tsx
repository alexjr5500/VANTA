import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CardTitle, CardDescription } from './Card';
import Skeleton from './Skeleton';
import GradientButton from './GradientButton';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), 'src/components', path), 'utf8');

describe('UI feedback consistency', () => {
  it('uses the canonical button for legacy gradient actions', () => {
    const html = renderToStaticMarkup(<GradientButton loading>Save</GradientButton>);
    expect(html).toContain('btn-primary');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
  });
  it('uses semantic card text and motion-safe skeletons', () => {
    const html = renderToStaticMarkup(<><CardTitle>Title</CardTitle><CardDescription>Description</CardDescription><Skeleton /></>);
    expect(html).toContain('text-[var(--text-primary)]');
    expect(html).toContain('text-[var(--text-secondary)]');
    expect(html).toContain('motion-safe:animate-pulse');
  });
  it('keeps menu route and feedback state accessibility contracts', () => {
    expect(read('AppLayout.tsx')).toContain("aria-current={isActive ? 'page' : undefined}");
    expect(read('ui/Toast.tsx')).toContain("role={toast.type === 'error' ? 'alert' : 'status'}");
    expect(read('ui/Toast.tsx')).toContain('aria-label="Dismiss notification"');
    expect(read('ui/DeleteConfirmDialog.tsx')).toContain('aria-describedby={descriptionId}');
  });
});
