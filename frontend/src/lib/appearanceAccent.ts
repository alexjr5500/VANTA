export const ACCENTS = ['gold', 'violet', 'sapphire', 'emerald', 'ruby', 'rose', 'platinum'] as const;
export type Accent = (typeof ACCENTS)[number];

/** Normalize old account settings and local preferences during rollout. */
export function normalizeAccent(value: unknown): Accent | undefined {
  if (value === 'monochrome') return 'violet';
  return ACCENTS.find(accent => accent === value);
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
  var accents = ${JSON.stringify(ACCENTS)};
  document.documentElement.dataset.accent =
    saved === 'monochrome' ? 'violet' :
    accents.indexOf(saved) >= 0 ? saved : 'gold';
} catch (_) {}`;
