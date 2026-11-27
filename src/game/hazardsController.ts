import type { Scene } from 'three';
import { SPEED_FACTOR } from '../core/constants';
import type { GameAudio } from '../audio/audio';
import type { RtsCamera } from '../render/camera/rtsCamera';
import { HazardRenderer } from '../render/hazards/hazardRenderer';
import { cityBudget } from '../sim/economy/budget';
import { sharesOf } from '../sim/economy/departments';
import { FacilityKind } from '../sim/facilities';
import { HAZARD_NAMES, floodLevel, interceptChance, warningTicks, type Hazard, type HazardKind, type HazardRecord } from '../sim/hazards/hazards';
import type { Sim } from '../sim/sim';
import { dateOf } from '../sim/state';
import { actions, ui, type HazardView } from '../ui/store';
import type { Post } from './council/voices';

const usd = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

const WARN_TITLE: Record<HazardKind, (h: Hazard) => string> = {
  earthquake: (h) => `Seismic alert: magnitude ${h.magnitude.toFixed(1)} earthquake`,
  flood: (h) => `Flood warning: the river will rise ${h.magnitude.toFixed(1)} m`,
  fire: () => 'Fire reported: brigade on its way',
  cyclone: (h) => `Category ${h.magnitude} cyclone approaching`,
  raid: (h) => `Air-raid warning: ${h.magnitude} hostile drones inbound`,
};

const RESIDENTS: Array<[string, string]> = [
  ['Ananya Rao', 'ananya.r'],
  ['Kabir Mehta', 'kabirm'],
  ['Farah Sheikh', 'farah_s'],
  ['Vikram Iyer', 'vik_iyer'],
  ['Meera Pillai', 'meerap'],
  ['Arjun Das', 'arjun.das'],
  ['Zoya Khan', 'zoyak'],
  ['Rohan Gupta', 'rohang'],
];

const REACTIONS: Record<HazardKind, { bad: string[]; good: string[] }> = {
  earthquake: {
    bad: ['The whole building swayed. Half our street is rubble now.', 'Still shaking. Is anyone checking the old blocks?'],
    good: ['Big quake and our block did not even crack. Good building codes!', 'The phone alarm gave us time to get out. Everyone safe here.'],
  },
  flood: {
    bad: ['Water up to the first floor. We lost everything downstairs.', 'Why do we keep building right on the riverbank?'],
    good: ['The river came up but the drains and the warnings worked.', 'Evacuated in time thanks to the alerts. Back home tomorrow.'],
  },
  fire: {
    bad: ['Saw the smoke from across the city. Where were the fire engines?', 'Three buildings gone on our road. Heartbreaking.'],
    good: ['Fire brigade had it out in minutes. Heroes.', 'Scary blaze tonight but they stopped it spreading.'],
  },
  cyclone: {
    bad: ['Roofs flying off all along our lane. Terrifying night.', 'Power out, trees down, house damaged. Need help here.'],
    good: ['Storm shelters were open and well run. Proud of this city.', 'That cyclone was huge and we came through it.'],
  },
  raid: {
    bad: ['Explosions downtown. How did those drones get through?', 'Our city needs a real air defence. This cannot happen again.'],
    good: ['Watched the interceptors light up the sky. Not one got through!', 'Air defence did its job tonight. Thank you, regiment.'],
  },
};

let postId = 900000;

/**
 * Disasters and raids in the running game: listens to the simulation, drives the
 * hazard renderer, plays the alarms, flashes the screen for lightning, and keeps the
 * HUD's alert banner, report card and department panel up to date.
 */
export class HazardsController {
  readonly renderer: HazardRenderer;
  private readonly flash: HTMLDivElement;
  private flashLevel = 0;
  private boomCooldown = 0;
  private launchCooldown = 0;
  private reportTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly sim: Sim,
    scene: Scene,
    private readonly audio: GameAudio,
    private readonly rig: RtsCamera,
    host: HTMLElement,
    private readonly enabled: boolean,
  ) {
    this.renderer = new HazardRenderer(scene);
    this.flash = document.createElement('div');
    this.flash.className = 'lightning-flash';
    host.appendChild(this.flash);
    sim.events.on('hazardWarned', (h) => this.onWarn(h));
    sim.events.on('hazardStruck', (h) => this.onStrike(h));
    sim.events.on('hazardEnded', (r) => this.onEnd(r));
    sim.events.on('budgetReview', (year) => {
      if (!this.enabled) return;
      ui.budgetReview.value = year;
      this.audio.play('notify');
    });
    sim.events.on('stateReplaced', () => {
      ui.hazard.value = null;
      ui.hazardReport.value = null;
      ui.budgetReview.value = null;
    });
    actions.setDepartment = (dept, share) => {
      sim.apply({ type: 'setDepartment', dept, share });
      this.hud();
    };
    actions.reviewBudget = () => {
      sim.apply({ type: 'reviewBudget' });
      ui.budgetReview.value = null;
    };
    actions.setDisasters = (on) => {
      sim.apply({ type: 'setDisasters', on });
      ui.disastersOn.value = on;
    };
    actions.dismissHazardReport = () => (ui.hazardReport.value = null);
  }

  /** Extra rain and storm darkness on top of the season's weather, 0..1. */
  get rain(): number {
    return this.renderer.rain;
  }

  get storm(): number {
    return this.renderer.storm;
  }

  update(dt: number, fraction: number, camDist: number): void {
    const s = this.sim.state;
    this.renderer.update(s, fraction, dt * SPEED_FACTOR[s.speed], camDist);
    this.rig.shake = this.renderer.shake;
    this.boomCooldown -= dt;
    this.launchCooldown -= dt;
    if (this.renderer.booms > 0 && this.boomCooldown <= 0) {
      this.audio.play('boom');
      this.boomCooldown = 0.25;
    }
    if (this.renderer.launches > 0 && this.launchCooldown <= 0) {
      this.audio.play('launch');
      this.launchCooldown = 0.3;
    }
    if (this.renderer.lightning) {
      this.flashLevel = 1;
      setTimeout(() => this.audio.play('thunder'), 300 + Math.random() * 900);
    }
    if (this.flashLevel > 0) {
      this.flashLevel = Math.max(0, this.flashLevel - dt * 5);
      this.flash.style.opacity = String(this.flashLevel * 0.55);
    }
  }

  private post(kind: HazardKind, good: boolean): void {
    const list = REACTIONS[kind][good ? 'good' : 'bad'];
    const [name, handle] = RESIDENTS[Math.floor(Math.random() * RESIDENTS.length)]!;
    const p: Post = { id: postId++, name, handle, text: list[Math.floor(Math.random() * list.length)]!, mood: good ? 'happy' : 'angry' };
    ui.posts.value = [p, ...ui.posts.value].slice(0, 3);
    setTimeout(() => (ui.posts.value = ui.posts.value.filter((x) => x.id !== p.id)), 26_000);
  }

  private onWarn(h: Hazard): void {
    this.audio.play(h.kind === 'raid' ? 'siren' : 'alarm');
    this.hud();
  }

  private onStrike(h: Hazard): void {
    if (h.kind === 'earthquake') this.audio.play('rumble');
    else if (h.kind === 'cyclone') this.audio.play('thunder');
    else if (h.kind === 'raid') this.audio.play('siren');
  }

  private onEnd(r: HazardRecord): void {
    const lines: string[] = [];
    const good = r.destroyed === 0;
    if (r.kind === 'raid') {
      lines.push(`${r.intercepted ?? 0} of ${r.drones ?? 0} drones shot down.`);
    }
    lines.push(r.destroyed === 0 ? 'No buildings were lost.' : `${r.destroyed} building${r.destroyed === 1 ? '' : 's'} destroyed; the sites are cleared and rebuilt within a few hours.`);
    if (r.casualties > 0) lines.push(`${r.casualties} resident${r.casualties === 1 ? '' : 's'} lost their lives.`);
    if (r.cost > 0) lines.push(`Clearing and repairs cost ${usd(r.cost)}.`);
    if (r.saved > 0) lines.push(`Preparation saved ${r.saved} building${r.saved === 1 ? '' : 's'} that would otherwise have fallen.`);
    lines.push(`Warning given: ${r.warning} seconds.`);
    const shares = sharesOf(this.sim.state);
    let tip = '';
    if (r.kind === 'raid') {
      tip =
        r.destroyed > 0
          ? `Defence gets ${shares[0]}% of income. Raise it in the City Bank (Departments), or build an air defence base, to shoot more drones down.`
          : 'The air defence held. Rich cities attract raiders: keep the defence budget up as the treasury grows.';
    } else {
      tip =
        r.destroyed > 0
          ? `Disaster management gets ${shares[1]}% of income. More money means longer warnings, stronger buildings and more people evacuated.${r.kind === 'fire' ? ' Fire stations nearby put fires out sooner.' : ''}${r.kind === 'flood' ? ' Avoid building on the lowest riverside land.' : ''}`
          : 'The city was ready. Keep the disaster budget funded: the next one may be bigger.';
    }
    const title = `${HAZARD_NAMES[r.kind]}${r.kind === 'earthquake' ? `, magnitude ${r.magnitude.toFixed(1)}` : r.kind === 'cyclone' ? `, category ${r.magnitude}` : r.kind === 'flood' ? `: the river rose ${r.magnitude.toFixed(1)} m` : r.kind === 'fire' ? `: ${r.magnitude} building${r.magnitude === 1 ? '' : 's'} caught fire` : ''}`;
    ui.hazardReport.value = { kind: r.kind, title, lines, tip, good };
    ui.hazard.value = null;
    this.post(r.kind, good);
    if (r.destroyed > 0) setTimeout(() => this.post(r.kind, false), 4000);
    clearTimeout(this.reportTimer);
    this.reportTimer = setTimeout(() => (ui.hazardReport.value = null), 45_000);
    this.hud();
  }

  /** The banner and the department panel. Called by the game's HUD timer. */
  hud(): void {
    const s = this.sim.state;
    const hz = s.hazards?.active ?? null;
    const speed = Math.max(1, SPEED_FACTOR[s.speed]);
    const secs = (ticks: number): number => Math.max(0, Math.ceil(ticks / 20 / speed));
    const env = { preparedness: this.sim.dept.preparedness, defence: this.sim.dept.defence, bases: [] as Array<[number, number]> };
    let bases = 0;
    for (const b of s.buildings) if (b && b.kind === FacilityKind.DefenceBase && b.progress >= 1) bases++;
    env.bases = Array.from({ length: bases }, () => [0, 0] as [number, number]);
    if (hz) {
      let view: HazardView;
      if (s.tick < hz.strikeAt) {
        const p = Math.round(interceptChance(env.defence, bases) * 100);
        const detail: Record<HazardKind, string> = {
          earthquake: 'Seismic sensors caught the first tremor. Residents are taking cover.',
          flood: 'Riverside homes are being evacuated. Low land will go under water.',
          fire: 'A blaze has broken out. Fire cover nearby decides how far it spreads.',
          cyclone: 'Shelters are open. Expect wind damage along the storm’s path.',
          raid: `Radar has them. Interceptors are ready: expect about ${p}% to be shot down.`,
        };
        view = { kind: hz.kind, phase: 'warning', title: WARN_TITLE[hz.kind](hz), detail: detail[hz.kind], seconds: secs(hz.strikeAt - s.tick), x: hz.x, z: hz.z };
      } else {
        let title = '';
        let detail = '';
        switch (hz.kind) {
          case 'earthquake':
            title = `Earthquake! Magnitude ${hz.magnitude.toFixed(1)}`;
            detail = hz.destroyed > 0 ? `${hz.destroyed} buildings down so far.` : 'Buildings are holding.';
            break;
          case 'flood':
            title = `Flooding: water at ${floodLevel(hz, s.tick).toFixed(1)} m`;
            detail = hz.destroyed > 0 ? `${hz.destroyed} buildings ruined by the water.` : 'Homes on higher ground are safe.';
            break;
          case 'fire':
            title = `Fire: ${hz.burning?.length ?? 0} building${hz.burning?.length === 1 ? '' : 's'} burning`;
            detail = hz.destroyed > 0 ? `${hz.destroyed} burnt down.` : 'Firefighters are at the scene.';
            break;
          case 'cyclone':
            title = `Cyclone over the city, category ${hz.magnitude}`;
            detail = hz.destroyed > 0 ? `${hz.destroyed} buildings damaged beyond repair.` : 'The storm is passing.';
            break;
          case 'raid': {
            const d = hz.drones ?? [];
            const down = d.filter((x) => x.shot >= 0 && s.tick >= x.shot).length;
            const hit = d.filter((x) => x.shot < 0 && s.tick >= x.t1).length;
            title = `Under attack: ${down} of ${d.length} drones shot down`;
            detail = hit > 0 ? `${hit} got through.` : 'The air defence is holding.';
            break;
          }
        }
        view = { kind: hz.kind, phase: 'active', title, detail, seconds: secs(hz.endAt - s.tick), x: hz.x, z: hz.z };
      }
      if (hz.kind === 'raid' && view.phase === 'active') {
        // Point "Show me" at the city, where the drones are going.
        const d = hz.drones?.[0];
        if (d) {
          view.x = d.tx;
          view.z = d.tz;
        }
      }
      ui.hazard.value = view;
    } else if (ui.hazard.value) ui.hazard.value = null;

    const shares = sharesOf(s);
    const b = cityBudget(s);
    const amounts = [b.defence, b.disaster, b.education, b.health, b.sanitation];
    ui.departments.value = {
      shares,
      amounts,
      ratios: this.sim.dept.ratios,
      preparedness: this.sim.dept.preparedness,
      defence: this.sim.dept.defence,
      intercept: interceptChance(env.defence, bases),
      raidWarning: Math.round(warningTicks('raid', env) / 20),
      disasterWarning: Math.round(warningTicks('flood', env) / 20),
      bases,
      mood: Math.round(this.sim.dept.mood * 100),
      prosperity: b.prosperity,
      history: (s.hazards?.history ?? []).slice().reverse(),
      year: dateOf(s.tick).year,
    };
    ui.disastersOn.value = !s.disastersOff;
    ui.unlockAll.value = !!s.unlockAll;
  }
}

