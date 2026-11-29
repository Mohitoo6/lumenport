import type { GameAudio } from '../audio/audio';
import { portalActive, portalAd, portalAdblock } from '../platform/portal';
import { cityBudget } from '../sim/economy/budget';
import type { Sim } from '../sim/sim';
import { ui } from '../ui/store';

/** A city grant from a rewarded video: twice the hourly income, at least this much. */
export const GRANT_MIN = 5000;
/** Real minutes between two city grants. */
export const GRANT_COOLDOWN_MIN = 12;

/**
 * Video ads on a portal build, placed by the portal's rules: rewarded videos only where the
 * player chooses them and there is another way to get the same thing (a city grant beside
 * the bank's loans; clearing rubble for free beside paying for it), and a midgame ad only
 * at a natural break (a council meeting ending). While a video plays the game is paused,
 * the sound is off and the screen is blocked; a failed video gives no reward and the game
 * carries on. Players with an ad blocker play normally and see the rewards marked
 * unavailable. Without a portal none of this appears.
 */
export class Ads {
  private grantAt = -Infinity;

  constructor(
    private readonly sim: Sim,
    private readonly audio: GameAudio,
  ) {}

  /** Checks what can be offered; call once the portal's SDK is up. */
  async start(): Promise<void> {
    if (!portalActive()) return;
    const blocked = await portalAdblock();
    ui.ads.value = { on: true, blocked, grant: this.grantAmount(), grantReadyIn: 0 };
  }

  grantAmount(): number {
    const b = cityBudget(this.sim.state);
    return Math.max(GRANT_MIN, Math.round((Math.max(0, b.income) * 2) / 500) * 500);
  }

  /** For the HUD: the grant's size and how long until it can be had again. */
  refresh(): void {
    const a = ui.ads.value;
    if (!a.on) return;
    const wait = Math.max(0, Math.ceil((this.grantAt + GRANT_COOLDOWN_MIN * 60_000 - performance.now()) / 1000));
    const grant = this.grantAmount();
    if (grant !== a.grant || wait !== a.grantReadyIn) ui.ads.value = { ...a, grant, grantReadyIn: wait };
  }

  private async play(kind: 'midgame' | 'rewarded'): Promise<boolean> {
    if (ui.adPlaying.value) return false;
    const s = this.sim.state;
    const speed = s.speed;
    const muted = this.audio.muted;
    ui.adPlaying.value = true;
    this.sim.apply({ type: 'setSpeed', speed: 0 });
    const result = await portalAd(kind, () => this.audio.setMuted(true));
    this.audio.setMuted(muted);
    this.sim.apply({ type: 'setSpeed', speed });
    ui.adPlaying.value = false;
    return result === 'finished';
  }

  /** "Watch a video for a city grant". Returns the amount paid, or 0. */
  async grant(): Promise<number> {
    if (performance.now() - this.grantAt < GRANT_COOLDOWN_MIN * 60_000) return 0;
    const amount = this.grantAmount();
    if (!(await this.play('rewarded'))) return 0;
    this.grantAt = performance.now();
    this.sim.state.funds += amount;
    this.refresh();
    return amount;
  }

  /** "Clear the rubble free with a video". True if it was cleared. */
  async clearRubble(): Promise<boolean> {
    if (!(await this.play('rewarded'))) return false;
    return this.sim.apply({ type: 'clearRubble', free: true }).ok;
  }

  /** A midgame ad at a natural break; the portal decides whether it is time for one. */
  async midgame(): Promise<void> {
    if (!ui.ads.value.on || ui.ads.value.blocked) return;
    await this.play('midgame');
  }
}
