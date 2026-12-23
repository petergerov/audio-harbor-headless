/**
 * Wide screens, and any phone on its side (an iPhone SE is 667 px wide there): too low for the
 * tab bar and mini player.
 */
export const DESKTOP_MQ = '(min-width: 700px), (min-width: 560px) and (max-height: 430px) and (orientation: landscape)';

/** Sidebar and header player on wide screens; tab bar, mini player and sheets on phones. */
export function isDesktopUi(): boolean {
  return window.matchMedia(DESKTOP_MQ).matches;
}

/** A short vibration where the browser has one (Android); a no-op elsewhere. */
export function haptic(style: 'light' | 'medium' = 'light'): void {
  try {
    if (navigator.vibrate) navigator.vibrate(style === 'medium' ? 12 : 8);
  } catch {
    /* not allowed here */
  }
}
