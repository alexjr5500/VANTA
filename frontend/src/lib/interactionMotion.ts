/**
 * Shared presentation-only motion for app controls, portals, drawers and native HTML.
 * This layer never intercepts actions, changes control state or repositions a menu.
 */
type Rect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export function menuTransformOrigin(anchor: Rect, panel: Rect): string {
  const percent = (center: number, start: number, size: number) =>
    size > 0 && Number.isFinite(center - start) && Number.isFinite(size)
      ? Math.round(Math.max(0, Math.min(100, (center - start) / size * 100)) * 100) / 100
      : 50;
  return `${percent(anchor.left + anchor.width / 2, panel.left, panel.width)}% ${percent(anchor.top + anchor.height / 2, panel.top, panel.height)}%`;
}

const MENU = '[data-vanta-origin-menu],[role="menu"],[role="listbox"],[popover]';
const CONTROL = 'button,summary,[role="button"],[role="switch"],[role="checkbox"],[role="combobox"],[data-vanta-menu-trigger],[data-vanta-toggle]';
const TOGGLE = '[role="switch"],[role="checkbox"],button[aria-pressed],[role="button"][aria-pressed],[data-vanta-toggle]';
const MENU_HINT = /\b(menu|options|actions|sort|filter|category|categories|history|navigation|switch account|repost|share|reply audience|more|folders|call type)\b/i;
const MENU_ICON = 'svg[class*="lucide-ellipsis"],svg[class*="lucide-more-"],svg[class*="lucide-menu"],svg[class*="lucide-chevron-down"],svg[class*="lucide-chevrons-up-down"],svg[class*="lucide-sliders-horizontal"]';

export function installInteractionMotion(doc: Document): () => void {
  const view = doc.defaultView;
  if (!view || !view.CSS?.supports('scale', '1 1') || !view.Element.prototype.animate) return () => {};
  const win = view;
  const preference = win.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => preference.matches || doc.documentElement.classList.contains('reduced-motion');
  const animations = new Set<Animation>();
  const byElement = new WeakMap<Element, Animation>();
  let stopWatching = () => {};
  let watchedControl: Element | null = null;

  function play(element: Element, frames: Keyframe[], duration: number) {
    if (reduced() || !element.isConnected || element.closest('[data-vanta-motion-ignore]')) return;
    byElement.get(element)?.cancel();
    try {
      // Independent CSS scale preserves existing transforms (including Framer Motion).
      const animation = element.animate(frames, { duration, easing: 'ease-out', fill: 'none' });
      byElement.set(element, animation);
      animations.add(animation);
      const done = () => {
        animations.delete(animation);
        if (byElement.get(element) === animation) byElement.delete(element);
      };
      animation.addEventListener('finish', done, { once: true });
      animation.addEventListener('cancel', done, { once: true });
    } catch {
      // Older WebViews retain their existing interaction unchanged.
    }
  }

  function squash(control: Element) {
    const thumb = control.querySelector('[data-vanta-toggle-thumb]') ??
      (control.matches('input[type="checkbox"]') ? control.closest('label')?.querySelector('[data-vanta-toggle-thumb]') : null);
    play(thumb ?? control, [
      { scale: '1 1', offset: 0 },
      { scale: thumb ? '1.18 0.84' : '1.04 0.92', offset: 0.32 },
      { scale: thumb ? '0.96 1.06' : '0.99 1.015', offset: 0.68 },
      { scale: '1 1', offset: 1 },
    ], 210);
  }

  function visible(element: Element) {
    if (!element.isConnected || element.closest('[hidden],[aria-hidden="true"],details:not([open]),dialog:not([open]),[data-vanta-motion-ignore]')) return false;
    if (!element.getClientRects().length) return false;
    const style = win.getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  function watchMenu(control: Element) {
    if (watchedControl === control || reduced()) return;
    stopWatching();
    const anchor = control.getBoundingClientRect();
    const existing = new Set(Array.from(doc.querySelectorAll(MENU)).filter(visible));
    const controlled = control.getAttribute('aria-controls')?.split(/\s+/) ?? [];
    let timer = 0;
    let frame = 0;
    const observer = new win.MutationObserver(schedule);
    function stop() {
      observer.disconnect();
      win.clearTimeout(timer);
      win.cancelAnimationFrame(frame);
      doc.removeEventListener('toggle', schedule, true);
      if (stopWatching === stop) {
        stopWatching = () => {};
        watchedControl = null;
      }
    }
    function scan() {
      frame = 0;
      if (reduced()) { stop(); return; }
      const fresh = Array.from(doc.querySelectorAll(MENU)).filter(panel => !existing.has(panel) && visible(panel));
      if (!fresh.length) return;
      const currentIds = control.getAttribute('aria-controls')?.split(/\s+/) ?? [];
      const linked = fresh.find(panel => [...controlled, ...currentIds].includes(panel.id));
      // Prefer an explicitly controlled panel and avoid scaling nested controls twice.
      const panels = linked ? [linked] : fresh.filter(panel => !fresh.some(other => other !== panel && other.contains(panel)));
      stop();
      for (const panel of panels) {
        const origin = menuTransformOrigin(anchor, panel.getBoundingClientRect());
        const drawer = panel.tagName === 'ASIDE';
        play(panel, [
          { scale: drawer ? '0.975 0.975' : '0.94 0.94', transformOrigin: origin, offset: 0 },
          { scale: drawer ? '1 1' : '1.012 1.012', transformOrigin: origin, offset: 0.72 },
          { scale: '1 1', transformOrigin: origin, offset: 1 },
        ], 190);
      }
    }
    function schedule() {
      if (!frame) frame = win.requestAnimationFrame(scan);
    }
    // Bounded observer only after user interaction; no permanent feed/scroll observer.
    observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'aria-hidden', 'style', 'aria-expanded'] });
    doc.addEventListener('toggle', schedule, true);
    timer = win.setTimeout(stop, 500);
    stopWatching = stop;
    watchedControl = control;
    schedule();
  }

  const disabled = (e: Element) => !!e.closest(':disabled,[aria-disabled="true"],[data-vanta-motion-ignore]');
  const menuTrigger = (control: Element) =>
    !control.matches('[role="tab"]') && (
      control.matches('summary,[aria-haspopup],[aria-expanded],[aria-controls],[data-vanta-menu-trigger],[role="combobox"]') ||
      !!control.querySelector(MENU_ICON) ||
      MENU_HINT.test([control.getAttribute('aria-label'), control.getAttribute('title'), control.textContent?.trim().slice(0, 80)].filter(Boolean).join(' '))
    );

  function click(event: MouseEvent) {
    if (!(event.target instanceof win.Element)) return;
    const control = event.target.closest(CONTROL);
    stopWatching();
    if (!control || disabled(control) || reduced()) return;
    if (control.matches(TOGGLE) && !control.matches('input,select,[role="tab"]')) squash(control);
    if (menuTrigger(control)) watchMenu(control);
  }

  function change(event: Event) {
    const control = event.target;
    if (control instanceof win.HTMLInputElement && control.type === 'checkbox' && !disabled(control)) squash(control);
  }

  function keyboard(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!(event.target instanceof win.Element)) return;
    const control = event.target.closest(CONTROL);
    if (control && !disabled(control) && menuTrigger(control)) watchMenu(control);
  }

  function autocomplete(event: Event) {
    if (!(event.target instanceof win.Element)) return;
    const control = event.target.closest('input[role="combobox"],[data-vanta-autocomplete-trigger]');
    if (control && !disabled(control)) watchMenu(control);
  }

  function cancelForPreference() {
    if (!reduced()) return;
    stopWatching();
    for (const animation of animations) animation.cancel();
    animations.clear();
  }

  const preferenceObserver = new win.MutationObserver(cancelForPreference);
  preferenceObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['class'] });
  preference.addEventListener('change', cancelForPreference);
  doc.addEventListener('click', click, true);
  doc.addEventListener('change', change, true);
  doc.addEventListener('keydown', keyboard, true);
  doc.addEventListener('focusin', autocomplete, true);
  doc.addEventListener('input', autocomplete, true);
  return () => {
    stopWatching();
    preferenceObserver.disconnect();
    preference.removeEventListener('change', cancelForPreference);
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('change', change, true);
    doc.removeEventListener('keydown', keyboard, true);
    doc.removeEventListener('focusin', autocomplete, true);
    doc.removeEventListener('input', autocomplete, true);
    for (const animation of animations) animation.cancel();
    animations.clear();
  };
}
