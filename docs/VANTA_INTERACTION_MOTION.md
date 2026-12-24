# VANTA interaction motion

The root client component installs shared, presentation-only motion for the web and Android WebView. Use semantic `role="switch"` or `aria-pressed` for custom binary controls; mark a switch knob `data-vanta-toggle-thumb` when only its thumb should squash. Native checkboxes animate on change. Legacy binary controls can opt in via `data-vanta-toggle`.

Menus with semantic `role="menu"`, `role="listbox"`, native popover or `data-vanta-origin-menu` animate from the opening control's measured center relative to the panel. Mark the surface, not its backdrop or trigger. Use `aria-expanded`, `aria-controls`, or `data-vanta-menu-trigger` for custom openers. Keep existing positioning, transitions, focus handling and event logic. OS-controlled native select/date picker popups retain their native behavior.

The layer uses independent CSS scale and no permanent body observer. It respects system and VANTA reduced motion, disabled controls, and older browsers without animation support. Use `data-vanta-motion-ignore` to opt out when needed.

## Staging acceptance

- Test settings and privacy switches, Admin and Creator Studio controls, feed/reel actions, messaging permission controls and native checkbox changes.
- Open options from upper/lower/left/right triggers; test the 3-dot menus, filter and category dropdowns, action sheets, account switcher, chat and navigation drawers.
- Verify keyboard operation, focus restoration, dismissal, rapid changes, scroll and touch interactions, and reduced motion.
- Check both web and physical Android WebView, including low-powered devices. Verify network requests and saved state are unchanged.
- No production change or release until acceptance and CI pass.
