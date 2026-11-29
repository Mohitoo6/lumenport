/**
 * Game portals (CrazyGames). On a portal build (`VITE_PORTAL=crazygames`) the game loads
 * the portal's SDK and tells it when the player is playing and when they are not, marks
 * big moments, follows the portal's mute switch, and turns off things portals do not
 * allow (our own email sign-in). Everywhere else every call here does nothing.
 *
 * The SDK must never stop the game: if it is blocked (ad blockers do) or slow, the game
 * starts anyway after a short wait, and every call is wrapped so a portal error is only
 * logged.
 */

interface CrazySdk {
  init(): Promise<void>;
  environment: 'local' | 'crazygames' | 'disabled';
  ad?: {
    requestAd(kind: 'midgame' | 'rewarded', callbacks: { adStarted?: () => void; adFinished?: () => void; adError?: (e: { code?: string }) => void }): unknown;
    hasAdblock?(): Promise<boolean>;
  };
  data?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  game: {
    loadingStart(): void;
    loadingStop(): void;
    gameplayStart(): void;
    gameplayStop(): void;
    happytime(): void;
    settings?: { muteAudio?: boolean };
    addSettingsChangeListener?(fn: (s: { muteAudio?: boolean }) => void): void;
  };
}

declare global {
  interface Window {
    CrazyGames?: { SDK: CrazySdk };
  }
}

const SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';

/** True on a portal build. */
export const PORTAL = (import.meta.env.VITE_PORTAL as string | undefined) === 'crazygames';

let sdk: CrazySdk | null = null;
let playing = false;
let muteListener: ((muted: boolean) => void) | null = null;

function safely(what: string, fn: (s: CrazySdk) => void): void {
  if (!sdk) return;
  try {
    fn(sdk);
  } catch (err) {
    console.warn(`Portal SDK: ${what} failed`, err);
  }
}

function loadScript(src: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = true;
    const timer = setTimeout(() => resolve(false), timeoutMs);
    el.onload = () => {
      clearTimeout(timer);
      resolve(true);
    };
    el.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    document.head.appendChild(el);
  });
}

/** Loads and starts the SDK (portal builds only). Resolves within a few seconds whatever happens. */
export async function initPortal(): Promise<void> {
  if (!PORTAL) return;
  const loaded = await loadScript(SDK_URL, 5000);
  const s = window.CrazyGames?.SDK;
  if (!loaded || !s) {
    console.warn('Portal SDK unavailable; playing without it');
    return;
  }
  try {
    await Promise.race([s.init(), new Promise((_, no) => setTimeout(() => no(new Error('init timed out')), 5000))]);
  } catch (err) {
    console.warn('Portal SDK init failed', err);
    return;
  }
  if (s.environment === 'disabled') return;
  sdk = s;
  safely('loadingStart', (x) => x.game.loadingStart());
  safely('settings', (x) => {
    x.game.addSettingsChangeListener?.((st) => {
      if (st.muteAudio !== undefined) muteListener?.(st.muteAudio);
    });
  });
}

/** Loading is done. */
export function portalLoaded(): void {
  safely('loadingStop', (x) => x.game.loadingStop());
}

/**
 * Whether the player is playing right now (not paused, not in a menu or a meeting).
 * Calls the SDK only when this changes.
 */
export function portalPlaying(now: boolean): void {
  if (now === playing) return;
  playing = now;
  safely(now ? 'gameplayStart' : 'gameplayStop', (x) => (now ? x.game.gameplayStart() : x.game.gameplayStop()));
}

/** A big moment (a milestone reached): use sparingly. */
export function portalHappy(): void {
  safely('happytime', (x) => x.game.happytime());
}

/** The portal's mute switch: the current value, and changes from now on. */
export function portalMute(fn: (muted: boolean) => void): void {
  muteListener = fn;
  const m = sdk?.game.settings?.muteAudio;
  if (m !== undefined) fn(m);
}

/** True when the portal's SDK is running (its saves and ads can be used). */
export function portalActive(): boolean {
  return sdk !== null;
}

/** The portal's save slot (synced to the player's portal account when signed in). */
export function portalGet(key: string): string | null {
  let v: string | null = null;
  safely('data.getItem', (x) => (v = x.data?.getItem(key) ?? null));
  return v;
}

export function portalSet(key: string, value: string): void {
  safely('data.setItem', (x) => x.data?.setItem(key, value));
}

export type AdResult = 'finished' | 'error';

/**
 * Shows a portal video ad. `started` runs when the video actually begins (mute then);
 * the promise settles when it ends or fails. Without a portal it fails at once.
 */
export function portalAd(kind: 'midgame' | 'rewarded', started: () => void): Promise<AdResult> {
  return new Promise((resolve) => {
    if (!sdk?.ad) return resolve('error');
    let settled = false;
    const done = (r: AdResult): void => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    try {
      sdk.ad.requestAd(kind, { adStarted: started, adFinished: () => done('finished'), adError: () => done('error') });
    } catch {
      done('error');
    }
    // A request that never answers must not hold the game: give up after a minute.
    setTimeout(() => done('error'), 60_000);
  });
}

/** Whether an ad blocker is stopping portal ads (rewards are then shown as unavailable). */
export async function portalAdblock(): Promise<boolean> {
  if (!sdk?.ad?.hasAdblock) return false;
  try {
    return await sdk.ad.hasAdblock();
  } catch {
    return false;
  }
}

/** Where the AI endpoint lives: the game's own server, or a hosted one for portal builds. */
export function apiUrl(path: string): string {
  const base = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
  return base.replace(/\/$/, '') + path;
}
