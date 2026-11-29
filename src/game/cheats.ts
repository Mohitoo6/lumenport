/**
 * Test codes for the developers: typed into the Ask box, they add money to the treasury
 * so every feature can be tried without grinding. Only SHA-256 hashes of the codes are in
 * the code, so reading the game's JavaScript does not reveal them. A code is recognised
 * here, before anything is sent to a model, so it never costs a token or reaches a log.
 */
const SALT = 'lumenport-cheat:';

export type CheatAction =
  | { kind: 'money'; amount: number }
  /** Unlocks zoning a whole road's length in one stroke (remembered in this browser). */
  | { kind: 'alongRoad' }
  /** Every building can be placed whatever the city's size. */
  | { kind: 'unlockAll' }
  /** Starts a disaster or raid now, to try the defences. */
  | { kind: 'hazard'; hazard: import('../sim/hazards/hazards').HazardKind }
  /** Ends whatever disaster or raid is under way. */
  | { kind: 'stopHazard' };

export interface CheatCode {
  /** SHA-256 of the salt and the code, in lowercase hex. */
  hash: string;
  /** Money codes (older form). */
  amount?: number;
  action?: CheatAction;
}

export const CHEAT_CODES: readonly CheatCode[] = [
  { hash: '899b5964249f1c2470eba75c8b946b404861ee0a4407b1d21a36a7e1939d070b', amount: 50_000 },
  { hash: 'f97c7c27a3fec10bf9a92ef93301a4e94091bb3761fcc788abfe295fb43b8fa1', amount: 100_000 },
  { hash: 'ee8dbb1a624bddfa5bafb86c57e39c975e5fde43e2b205fc0ecd6407c9f38ff2', amount: 150_000 },
  { hash: 'fb58446642fb2438c6a05243bcfa6092c77b034f02ab2d970e4d7593ca7edfb4', action: { kind: 'alongRoad' } },
  { hash: '91f8daeac851fc76ea9541eb1c0c77629674da8c9c89d7407a7f2be207cb1ec7', action: { kind: 'unlockAll' } },
  { hash: 'ca4d3e8f7cea7b7f9b3a7933c1972706195330870646bc3fc206538d937d4858', action: { kind: 'hazard', hazard: 'earthquake' } },
  { hash: 'a665d92dcc7f34d754e07d8122464cdde8ff353df045b7322a9d3d840db08214', action: { kind: 'hazard', hazard: 'flood' } },
  { hash: 'e0f8fc3998ba49edde52885eb981d8682a845ddeebc187ef023e5e0dbcb1361f', action: { kind: 'hazard', hazard: 'fire' } },
  { hash: '0b7d7f7bbcfb7736d3896848c2cf2df1a7f8ba2813f195443a324e619edcdfff', action: { kind: 'hazard', hazard: 'cyclone' } },
  { hash: 'db9643dbeff8c1ad137c226d746cd074b18e716ab9c2ec2a4cabf10c60830bcb', action: { kind: 'hazard', hazard: 'raid' } },
  { hash: 'd619eba42363c465243a463fa70f7685193e4d0565d6abd8736c5c5d262d7a86', action: { kind: 'stopHazard' } },
];

/** The hash a typed text is compared by, or null when it cannot be a code. */
export async function codeHash(text: string): Promise<string | null> {
  const t = text.trim().toLowerCase();
  if (t.length < 6 || t.length > 40 || /\s/.test(t) || !globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SALT + t));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The money a test code grants, or 0 when the text is not one (or not a money code). */
export async function cheatAmount(text: string, codes: readonly CheatCode[] = CHEAT_CODES): Promise<number> {
  const a = await cheatAction(text, codes);
  return a?.kind === 'money' ? a.amount : 0;
}

/** What a typed text does as a test code, or null when it is not one. */
export async function cheatAction(text: string, codes: readonly CheatCode[] = CHEAT_CODES): Promise<CheatAction | null> {
  const hash = await codeHash(text);
  const c = hash ? codes.find((x) => x.hash === hash) : undefined;
  if (!c) return null;
  return c.action ?? (c.amount ? { kind: 'money', amount: c.amount } : null);
}

const ALONG_KEY = 'metropolis.unlock.alongRoad';

/** Whether this browser has unlocked whole-road zoning. */
export function alongRoadUnlocked(): boolean {
  try {
    return localStorage.getItem(ALONG_KEY) === '1';
  } catch {
    return false;
  }
}

export function unlockAlongRoad(): void {
  try {
    localStorage.setItem(ALONG_KEY, '1');
  } catch {
    // Without storage the unlock lasts for this visit only.
  }
}
