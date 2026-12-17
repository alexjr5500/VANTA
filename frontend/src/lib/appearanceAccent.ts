export type Accent = 'gold' | 'violet' | 'sapphire';

/** Normalize old account settings and local preferences during rollout. */
export function normalizeAccent(value: unknown): Accent | undefined {
  if (value === 'gold') return 'gold';
  if (value === 'violet' || value === 'monochrome') return 'violet';
  if (value === 'sapphire') return 'sapphire';
  return undefined;
}


// Use the same attribute for hydration and a live preference change. The CSS
// palette is reversible: assigning another accent replaces the previous override.
export function applyAccentToRoot(root: Pick<HTMLElement, 'dataset'>, accent: Accent) {
  root.dataset.accent = accent;
}

// Static first-paint script: restore the last selected accent before React
// hydrates. AccountSettingsSync remains authoritative after authentication.
export const appearanceBootstrapScript = `try {
  var saved = localStorage.getItem('vanta_accent');
  document.documentElement.dataset.accent =
    saved === 'violet' || saved === 'monochrome' ? 'violet' :
    saved === 'sapphire' ? 'sapphire' : 'gold';
} catch (_) {}`;
