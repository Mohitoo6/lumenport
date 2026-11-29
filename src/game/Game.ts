import { Vector3 } from 'three';
import { MONTH_NAMES, SEASONS, SPEED_FACTOR, TICKS_PER_HOUR, TICK_MS, WORLD } from '../core/constants';
import { GameAudio } from '../audio/audio';
import { saves } from '../platform/idb';
import { cloneState, metaOf, validateState, type SaveMeta } from '../sim/save/serialize';
import { cloudEnabled, cloudSaves, signInWithEmail, signInWithGoogle, signOut, watchAccount, type Account } from '../platform/cloud';
import { nudgeDismissals } from '../ui/AccountPanel';
import { createState, type GameState } from '../sim/state';
import { CouncilController } from './council/controller';
import { browserKV } from './council/storage';
import { saveStats } from './council/telemetry';
import { AssistantController } from './assistant/controller';
import { cityAlerts } from './assistant/situation';
import type { RoadType } from '../sim/roads/types';
import { CameraInput } from './input';
import { loadPbr, loadTextureArray, loadWarnings } from '../render/assets/loader';
import { makeNoiseTexture, makeWaterNormalTexture } from '../render/assets/procedural';
import { Atmosphere } from '../render/atmosphere';
import { Rain } from '../render/weather/rain';
import { Planes } from '../render/airport/planes';
import { Pedestrians } from '../render/people/pedestrians';
import { SEASON_SPECS, skyAt, type Sky, type Weather } from '../sim/seasons';
import { RtsCamera, type CameraPose } from '../render/camera/rtsCamera';
import { BuildingRenderer } from '../render/buildings/buildingRenderer';
import { TownHallDoors, doorFrame, townHallOf } from '../render/buildings/townHallDoors';
import { MetroRenderer } from '../render/metro/metroRenderer';
import { Chamber } from '../render/council/chamber';
import { Cinematic, type CinePhase } from '../render/council/cinematic';
import { CHIEF_SECRETARY, MINISTER_BY_ID } from './council/ministries';
import { createCityMaterial } from '../render/buildings/cityMaterial';
import { CITY_LAYERS } from '../render/buildings/geo';
import { Engine } from '../render/engine';
import { QUALITY, loadQuality, qualityChosen, saveQuality, type Quality, type QualityId } from '../render/quality';
import { TreeRenderer } from '../render/props/treeRenderer';
import { createRoadMaterials } from '../render/roads/roadMaterials';
import { RoadRenderer } from '../render/roads/roadRenderer';
import { DataOverlay } from '../render/overlays/dataOverlay';
import { ZoneOverlay } from '../render/overlays/zoneOverlay';
import { ShadowFitter } from '../render/shadows';
import { ToolPreview } from '../render/tools/toolPreview';
import { VehicleRenderer } from '../render/traffic/vehicleRenderer';
import { TERRAIN_LAYERS, createTerrainMaterial } from '../render/terrain/terrainMaterial';
import { TerrainRenderer } from '../render/terrain/terrainRenderer';
import { WaterRenderer } from '../render/water/waterRenderer';
import type { Command, CommandResult } from '../sim/commands';
import { LOAN_TIERS, creditView, emptyReport, loanOffer, cityBudget } from '../sim/economy/budget';
import { alongRoadUnlocked, cheatAction, unlockAlongRoad } from './cheats';
import { HazardsController } from './hazardsController';
import { portalActive, portalGet, portalHappy, portalMute, portalPlaying, portalSet } from '../platform/portal';
import { decodeCity, encodeCity } from '../platform/compactSave';
import { DriveMode } from './drive';
import { Ads } from './ads';
import { CHALLENGES, bestStars, recordStars, type Challenge, type ChallengeStart } from './challenges';
import { rubbleCost } from '../sim/sim';
import { Birds } from '../render/props/birds';
import { GiantWheels } from '../render/buildings/giantWheel';
import { HAZARD_NAMES } from '../sim/hazards/hazards';
import { capacityOf } from '../sim/economy/capacity';
import { FACILITIES, FacilityKind, Service } from '../sim/facilities';
import { POWERED, WATERED } from '../sim/utilities/network';
import { DENSITY_NAMES, ZONE_NAMES, ZoneType, stageOf, zoneDensity, zoneType } from '../sim/zoning/zones';
import { CELL, MAP } from '../core/constants';
import { heightAt } from '../sim/map/terrain';
import { TreeSpecies } from '../sim/map/trees';
import { Sim } from '../sim/sim';
import { dateOf } from '../sim/state';
import { GOALS, currentGoal } from '../sim/goals';
import { actions, ui } from '../ui/store';
import { ToolManager } from './tools/toolManager';

export interface GameOptions {
  seed: number;
  /** Council mode from the URL: 'demo' forces scripted ministers and enables auto requests in shots mode. */
  council?: string;
  /** Screenshot mode: no edge scrolling, no hints, deterministic start. */
  shots: boolean;
  dev: boolean;
}

const MAX_TICKS_PER_FRAME = 8;
/** Commands Undo can take back, and how the toast names them. */
const UNDO_LABEL: Partial<Record<Command['type'], string>> = {
  buildRoad: 'the road',
  upgradeRoad: 'the road upgrade',
  bulldozeRoad: 'the demolished road',
  bulldozeBuilding: 'the demolition',
  zoneRect: 'the zoning',
  zoneAlong: 'the zoning',
  placeFacility: 'the new building',
  buildMetro: 'the metro line',
  removeMetro: 'the removed metro line',
};
const UNDO_DEPTH = 8;
/** Keys of the city in a portal's save slot. */
const PORTAL_CITY = 'lumenport.city';
const PORTAL_META = 'lumenport.meta';

/** Wires the simulation, renderer, input and HUD together and runs the frame loop. */
export class Game {
  readonly sim: Sim;
  readonly engine: Engine;
  readonly rig: RtsCamera;
  readonly atmosphere: Atmosphere;
  readonly shadows: ShadowFitter;
  terrain!: TerrainRenderer;
  water!: WaterRenderer;
  trees!: TreeRenderer;
  roads!: RoadRenderer;
  buildings!: BuildingRenderer;
  vehicles!: VehicleRenderer;
  preview!: ToolPreview;
  zones!: ZoneOverlay;
  overlay!: DataOverlay;
  private inspectId = -1;
  private overlayTimer = 0;
  tools!: ToolManager;
  input!: CameraInput;
  ready = false;
  frameCount = 0;

  private last = 0;
  private acc = 0;
  private simMs = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 0;
  private frameMs = 0;
  private lastDay = -1;
  private hudTimer = 1;
  private goalTimer: ReturnType<typeof setTimeout> | undefined;
  private clockHeld = false;
  /** A fixed time of day for scripted runs, or null to follow the simulation. */
  private heldHour: number | null = null;
  readonly audio = new GameAudio();
  council!: CouncilController;
  assistant!: AssistantController;
  doors!: TownHallDoors;
  metro!: MetroRenderer;
  cinematic!: Cinematic;
  /** The council chamber, built the first time the council sits. */
  private chamber: Chamber | null = null;
  private readonly lookTmp = new Vector3();
  private rain: Rain | null = null;
  private planes: Planes | null = null;
  private people: Pedestrians | null = null;
  /** Disasters and raids: effects, alarms, the alert banner. */
  hazards!: HazardsController;
  /** The city tour: driving the player's car through the city. */
  drive!: DriveMode;
  /** Portal video ads (portal builds only). */
  ads!: Ads;
  private birds: Birds | null = null;
  private wheels: GiantWheels | null = null;
  /** A sky set by a script (for screenshots), instead of the one the calendar gives. */
  private heldSky: Sky | null = null;
  /** The weather a script asked to show in the top bar along with `heldSky`. */
  private heldWeather: Weather | null = null;
  private quality: Quality = QUALITY[loadQuality()];
  /** The shadow map is redrawn only when something that casts or receives shadows changed. */
  private shadowDirty = true;
  private readonly shadowDir = new Vector3();
  private carShadows = true;
  private lastInput = 0;
  private lastMove = 0;
  /** The opening fly-in, while it runs: from high over the map down to the starting view. */
  private intro: { t: number; from: CameraPose; to: CameraPose; set: CameraPose } | null = null;
  private lastFrame = 0;
  /** Frame rate the loop is pacing itself to right now. */
  targetFps = 60;
  private autosaveTimer = 0;
  private cloudTimer = 0;
  /** The signed-in player, if accounts are on. */
  private account: Account | null = null;
  /** Tick of the last cloud autosave, so an idle city is not uploaded again. */
  private cloudTick = -1;
  private resumeOffered = false;
  /** The sign-in suggestion is shown at most once a visit. */
  private nudgeShown = false;
  private slowFrames = 0;
  private fastSeconds = 0;
  private resCooldown = 0;
  private readonly camPos = new Vector3();

  private constructor(
    readonly canvas: HTMLCanvasElement,
    readonly options: GameOptions,
  ) {
    this.sim = Sim.create(options.seed);
    this.rig = new RtsCamera(canvas.clientWidth / Math.max(1, canvas.clientHeight));
    this.rig.heightAt = (x, z) => heightAt(this.sim.state.heights, x, z);
    this.engine = new Engine(canvas, this.rig.camera);
    this.atmosphere = new Atmosphere(this.engine.renderer, this.engine.scene);
    this.shadows = new ShadowFitter(this.atmosphere.sun);
    this.engine.renderer.shadowMap.autoUpdate = false;
  }

  static async create(canvas: HTMLCanvasElement, options: GameOptions): Promise<Game> {
    const game = new Game(canvas, options);
    await game.init();
    return game;
  }

  private async init(): Promise<void> {
    // The opening screen counts from here, when it first appears, not from page load.
    const openedAt = performance.now();
    const { engine, sim, atmosphere } = this;
    const state = sim.state;
    const aniso = Math.min(8, engine.renderer.capabilities.getMaxAnisotropy());

    ui.loading.value = 'Loading sky and terrain';
    const [, diff, nor, arm, asphalt, pavement, concrete, grass] = await Promise.all([
      atmosphere.load(),
      loadTextureArray(TERRAIN_LAYERS, 'diff', 1024, aniso),
      loadTextureArray(TERRAIN_LAYERS, 'nor', 1024, aniso),
      loadTextureArray(TERRAIN_LAYERS, 'arm', 1024, aniso),
      loadPbr('asphalt', aniso),
      loadPbr('pavement', aniso),
      loadPbr('concrete', aniso),
      loadPbr('grass', aniso),
    ]);
    ui.loading.value = 'Loading building materials';
    const [cityDiff, cityNor, cityArm] = await Promise.all([
      loadTextureArray(CITY_LAYERS, 'diff', 512, aniso),
      loadTextureArray(CITY_LAYERS, 'nor', 512, aniso),
      loadTextureArray(CITY_LAYERS, 'arm', 512, aniso),
    ]);
    const noise = makeNoiseTexture();
    const waterNormal = makeWaterNormalTexture();

    ui.loading.value = 'Building the landscape';
    await nextFrame();
    this.preview = new ToolPreview(() => sim.state.heights);
    engine.scene.add(this.preview.group);
    this.zones = new ZoneOverlay(state.zone);
    this.preview.fx.zoneTex.value = this.zones.texture;
    this.preview.zoneOverlay = this.zones;
    this.overlay = new DataOverlay();
    this.preview.fx.overlayTex.value = this.overlay.texture;
    this.preview.fx.overlayAlpha = this.overlay.alpha;
    this.terrain = new TerrainRenderer(state.heights, state.seed, createTerrainMaterial({ diff, nor, arm, noise }, this.preview.fx, atmosphere.uniforms));
    engine.scene.add(this.terrain.group);
    this.water = new WaterRenderer(state.heights, state.seed, waterNormal, noise, atmosphere.uniforms);
    engine.scene.add(this.water.mesh);
    this.trees = new TreeRenderer(state.trees, state.heights, atmosphere.uniforms, noise);
    engine.scene.add(this.trees.group);
    this.roads = new RoadRenderer(
      state,
      createRoadMaterials({ asphalt, pavement, concrete, grass }, noise, this.preview.fx),
      this.trees.lodGeometry(TreeSpecies.Oak, 1),
      this.trees.material,
      atmosphere.uniforms.uNight,
    );
    engine.scene.add(this.roads.group);
    this.buildings = new BuildingRenderer(
      state.buildings,
      createCityMaterial({ diff: cityDiff, nor: cityNor, arm: cityArm }, atmosphere.uniforms, this.preview.fx),
      this.trees.lodGeometry(TreeSpecies.Oak, 1),
      this.trees.material,
    );
    engine.scene.add(this.buildings.group);
    this.vehicles = new VehicleRenderer();
    engine.scene.add(this.vehicles.group);
    this.doors = new TownHallDoors();
    engine.scene.add(this.doors.group);
    this.metro = new MetroRenderer();
    engine.scene.add(this.metro.group);
    this.metro.rebuild(state);
    this.preview.metroPreview = (pts, ok) => this.metro.setPreview(this.sim.state, pts, ok);
    sim.events.on('metroChanged', () => {
      this.metro.rebuild(this.sim.state);
      this.shadowDirty = true;
    });
    this.hazards = new HazardsController(sim, this.engine.scene, this.audio, this.rig, this.canvas.parentElement ?? document.body, !this.options.shots);
    // Scripted screenshot runs keep their cities exactly as scripted.
    sim.autoHazards = !this.options.shots;
    ui.alongRoad.value = alongRoadUnlocked();
    this.drive = new DriveMode(sim, this.engine.scene);
    this.ads = new Ads(sim, this.audio);
    actions.adGrant = () =>
      void this.ads.grant().then((amount) => {
        if (amount > 0) {
          ui.funds.value = Math.floor(this.sim.state.funds);
          this.audio.play('cash');
          this.tools.toast(`City grant: $${amount.toLocaleString('en-US')} added to the treasury.`, 'ok');
        } else this.tools.toast('No video right now: try again later, or take a loan from the bank.', 'info');
      });
    actions.clearRubble = (free) => {
      if (!free) {
        const r = this.sim.apply({ type: 'clearRubble' });
        this.tools.toast(r.ok ? `Rubble cleared for $${(r.cost ?? 0).toLocaleString('en-US')}: the land will be rebuilt.` : (r.reason ?? 'Nothing to clear'), r.ok ? 'ok' : 'bad');
        return;
      }
      void this.ads.clearRubble().then((ok) => this.tools.toast(ok ? 'Rubble cleared: the land will be rebuilt.' : 'No video right now: the rubble clears on its own in a few hours, or pay to clear it.', ok ? 'ok' : 'info'));
    };
    actions.toggleTour = () => this.toggleTour();
    actions.startChallenge = (id) => this.startChallenge(id);
    actions.endChallenge = (next) => this.endChallenge(next);
    ui.challengeStars.value = bestStars();
    actions.photo = (on) => this.setPhoto(on);
    actions.savePhoto = () => this.savePhoto();
    actions.tourView = () => this.drive.toggleView();
    actions.tourAuto = () => this.drive.toggleAuto();
    this.cinematic = new Cinematic(this.canvas.parentElement ?? document.body, this.doors);
    this.cinematic.onPhase = (p) => this.onCinePhase(p);
    this.cinematic.onInside = () => {
      if (this.cinematic.inside) this.chamber?.enterFromDoor();
      this.onCinePhase(this.cinematic.phase);
    };

    const dirty = (): void => {
      this.shadowDirty = true;
    };
    for (const ev of ['terrainChanged', 'treesChanged', 'roadsChanged', 'buildingsChanged', 'stateReplaced'] as const) sim.events.on(ev, dirty);
    sim.events.on('terrainChanged', (r) => {
      this.terrain.updateRect(r);
      this.water.updateHeights(sim.state.heights);
    });
    sim.events.on('treesChanged', (r) => this.trees.updateRect(r));
    sim.events.on('roadsChanged', (c) => this.roads.onChange(c));
    sim.events.on('buildingsChanged', (c) => {
      this.buildings.onChange(c);
      this.doors.attach(townHallOf(sim.state.buildings));
    });
    sim.events.on('zonesChanged', (r) => this.zones.update(r));
    sim.events.on('speedChanged', (s) => (ui.speed.value = s as 0 | 1 | 2 | 3));

    this.input = new CameraInput(this.canvas, this.rig, () => sim.state.heights, {
      edgeScroll: !this.options.shots,
      // Zoning paints with a drag; every other tool (and no tool) lets a drag move the map.
      leftDragPans: () => ui.tool.value !== 'zone',
      scrollMode: () => ui.scrollMode.value,
    });
    this.tools = new ToolManager(
      this.canvas,
      this.rig,
      sim,
      this.preview,
      (id) => this.buildings.heightOf(id),
      (id) => {
        this.inspectId = id;
        this.hudTimer = 1;
      },
    );
    actions.setSpeed = (speed) => void sim.apply({ type: 'setSpeed', speed });
    actions.selectTool = (tool) => this.tools.select(tool);
    actions.setRoadType = (type) => this.tools.setRoadType(type);
    actions.setRoadMode = (mode) => this.tools.setRoadMode(mode);
    actions.setZone = (type, density) => this.tools.setZone(type as 0 | 1 | 2 | 3, density as 1 | 2 | 3);
    actions.setFacility = (kind) => this.tools.setFacility(kind);
    actions.setZoneMode = (mode) => this.tools.setZoneMode(mode);
    this.council = new CouncilController({
      sim,
      cityName: () => sim.state.cityName,
      lookAt: (x, z) => this.rig.setPose({ x, z, dist: Math.max(260, Math.min(this.rig.goal.dist, 700)) }),
      speed: () => sim.state.speed,
      setSpeed: (speed) => void sim.apply({ type: 'setSpeed', speed }),
      chime: (kind) => this.audio.play(kind === 'request' ? 'notify' : 'gavel'),
    });
    this.council.auto = !this.options.shots || this.options.council !== undefined;
    this.council.forceDemo = this.options.council === 'demo';
    actions.convene = (key) => void this.convene(key);
    actions.startCouncil = (note, lang, demo) => this.council.start(note, lang, demo);
    actions.approveOption = (id, withLoan) => this.council.approve(id, withLoan);
    actions.skipSpeech = () => this.council.skip();
    actions.closeCouncil = () => this.closeCouncil();
    this.assistant = new AssistantController({
      sim,
      issues: () => this.council.issues.map((i) => ({ key: i.key, title: i.title, severity: i.severity, summary: i.summary })),
      tool: () => this.toolLabel(),
      hour: () => this.simHour(),
    });
    // The assistant's calls are counted with the council's: one set of AI numbers.
    this.assistant.onCall = (call) => {
      ui.assistantCalls.value = [call, ...ui.assistantCalls.value].slice(0, 8);
      if (call.promptTokens === 0) return;
      ui.aiStats.value = { ...ui.aiStats.value, assistantCalls: ui.aiStats.value.assistantCalls + 1, assistantTokens: ui.aiStats.value.assistantTokens + call.promptTokens + call.completionTokens };
      saveStats(browserKV(), ui.aiStats.value);
    };
    actions.askAssistant = (q) => void this.ask(q);
    actions.clearAssistant = () => this.assistant.clear();
    actions.assistantAction = (a) => {
      switch (a.type) {
        case 'council':
          ui.assistant.value = { ...ui.assistant.value, open: false };
          this.convene(a.issue);
          break;
        case 'tool':
          if (a.tool === 'road' || a.tool === 'avenue') this.tools.setRoadType((a.tool === 'avenue' ? 1 : 0) as RoadType);
          else if (a.tool === 'zone') this.tools.setZone(a.zone ?? 1, 1);
          else if (a.tool === 'place' && a.facility) this.tools.setFacility(a.facility);
          else if (a.tool === 'bulldoze') this.tools.select('bulldoze');
          break;
        case 'view':
          actions.setOverlay(a.overlay as Parameters<typeof actions.setOverlay>[0]);
          break;
        case 'budget':
          ui.showBudget.value = true;
          break;
      }
    };
    actions.dismissRequest = () => this.council.dismissRequest();
    actions.lookAt = (x, z) => this.rig.setPose({ x, z });
    actions.setOverlay = (id) => {
      sim.refreshFields();
      this.overlay.set(id, sim);
      ui.overlay.value = id;
    };
    actions.cycleTimeMode = () => {
      const next = ui.timeMode.value === 'auto' ? 'day' : ui.timeMode.value === 'day' ? 'night' : 'auto';
      ui.timeMode.value = next;
      this.clockHeld = false;
    };
    actions.newCity = (seed, sandbox) => {
      // Keep the city being left behind, in case this was a mistake.
      void this.saveTo('autosave').then(() => {
        const next = createState(seed);
        next.sandbox = sandbox;
        this.loadState(next);
        ui.menuNote.value = 'New city started. The previous one is in Autosave.';
      });
    };
    actions.save = (slot) =>
      void this.saveTo(slot).then((ok) => {
        ui.menuNote.value = ok ? 'City saved.' : 'Could not save: storage is unavailable.';
        if (ok) this.nudgeSignIn();
      });
    actions.load = (slot) => void this.loadFrom(slot);
    actions.refreshSaves = () => void this.refreshSaves();
    this.setUpAccounts();
    actions.setMuted = (m) => {
      this.audio.setMuted(m);
      ui.muted.value = m;
    };
    ui.muted.value = this.audio.muted;
    ui.volumes.value = { ...this.audio.volumes };
    actions.setVolumes = (v) => {
      this.audio.setVolumes(v);
      ui.volumes.value = { ...this.audio.volumes };
    };
    sim.events.on('stateReplaced', () => this.onStateReplaced());
    // Leaving or hiding the tab saves the city, so nothing is lost when a player just closes it.
    if (!this.options.shots) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && this.ready) void this.autosave();
      });
    }
    // The bank's chart: the treasury at the end of each game hour, the last day kept.
    ui.fundsHistory.value = [Math.floor(sim.state.funds)];
    sim.events.on('hourPassed', () => (ui.fundsHistory.value = [...ui.fundsHistory.value, Math.floor(this.sim.state.funds)].slice(-25)));
    sim.events.on('stateReplaced', () => (ui.fundsHistory.value = [Math.floor(this.sim.state.funds)]));
    sim.events.on('goalReached', (g) => {
      const next = currentGoal(sim.state);
      ui.goalBanner.value = { title: g.title, reward: sim.state.sandbox ? 0 : g.reward, next: next?.title ?? null };
      // The big milestones are worth a celebration on a portal.
      if (g.reward >= 12000) portalHappy();
      this.audio.play('notify');
      clearTimeout(this.goalTimer);
      this.goalTimer = setTimeout(() => (ui.goalBanner.value = null), 6000);
    });
    sim.beforeCommand = (cmd) => this.snapshotFor(cmd);
    // A loaded or new city starts with nothing to undo.
    sim.events.on('stateReplaced', () => {
      this.popSeen = -1;
      // Loading another city ends a challenge (starting one installs its own city).
      if (!this.startingChallenge && !this.undoing) this.challenge = null;
      if (this.undoing) return;
      this.undoStack.length = 0;
      ui.undo.value = null;
    });
    actions.undo = () => this.undo();
    sim.events.on('command', ({ cmd, result }) => {
      // A refused command changed nothing: its undo snapshot is not needed.
      if (UNDO_LABEL[cmd.type] && this.undoStack.length && !result.ok) this.undoStack.pop();
      if (UNDO_LABEL[cmd.type]) ui.undo.value = this.undoStack[this.undoStack.length - 1]?.label ?? null;
      this.assistant?.noteCommand(cmd, result);
      if (!result.ok) {
        if (cmd.type !== 'setTax' && result.reason !== 'Too short') this.audio.play('error');
        return;
      }
      switch (cmd.type) {
        case 'buildRoad':
        case 'placeFacility':
          this.audio.play('place');
          break;
        case 'zoneRect':
          this.audio.play('zone');
          break;
        case 'bulldozeRoad':
        case 'bulldozeBuilding':
          this.audio.play('bulldoze');
          break;
        case 'takeLoan':
          this.audio.play('cash');
          break;
        case 'setSpeed':
          this.audio.play('click');
          break;
      }
    });
    actions.closeInspect = () => {
      this.inspectId = -1;
      ui.inspect.value = null;
    };
    actions.setTax = (zone, rate) => {
      sim.apply({ type: 'setTax', zone, rate });
      this.hudTimer = 1;
    };
    actions.takeLoan = (tier) => {
      sim.apply({ type: 'takeLoan', tier });
      this.hudTimer = 1;
    };
    window.addEventListener('keydown', this.onKey);
    // Any input counts as activity: the loop runs at full rate for a moment afterwards.
    for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const) window.addEventListener(ev, this.onActivity, { passive: true });
    actions.setQuality = (id) => this.applyQuality(id, true);
    this.applyQuality(this.quality.id, false);
    window.addEventListener('resize', this.onResize);

    // Every city has a town hall from the start; screenshot runs found it when they need it.
    if (!this.options.shots) this.ensureTownHall();
    this.rig.setPose({ x: WORLD * 0.5, z: WORLD * 0.52, yaw: 0.55, pitch: 0.74, dist: 620 }, true);
    ui.cityName.value = state.cityName;
    ui.speed.value = state.speed;
    // Off by default even in dev builds; backtick shows it.
    ui.showDev.value = false;
    // The camera help starts open on roomy screens; small ones (portal iframes) keep it folded.
    ui.showHelp.value = !this.options.shots && window.innerHeight >= 820;
    // Screenshot runs hold the afternoon light unless a test asks otherwise.
    ui.timeMode.value = this.options.shots ? 'day' : 'auto';
    // Scripted runs sit at mid-afternoon, with midday traffic, unless a script sets the time.
    this.heldHour = this.options.shots ? 14.5 : null;
    this.atmosphere.setHour(this.options.shots ? 14.5 : this.simHour());
    this.onResize();

    // Compile shaders and upload textures before revealing the scene.
    this.last = performance.now();
    this.step(this.last);
    await nextFrame();
    this.step(performance.now());
    await nextFrame();
    if (loadWarnings.length) console.warn('[assets]', loadWarnings.join('; '));
    // Let the opening screen finish drawing its skyline, even when everything was cached.
    const cinematic = !this.options.shots && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (cinematic) await new Promise((done) => setTimeout(done, Math.max(0, openedAt + INTRO_MIN_MS - performance.now())));
    if (cinematic) this.startIntro();
    ui.loading.value = null;
    this.ready = true;
    requestAnimationFrame(this.loop);
  }

  exec(cmd: Command): CommandResult {
    return this.sim.apply(cmd);
  }

  /** Puts the camera high over the map, turned away, ready to swoop down to the start view. */
  private startIntro(): void {
    const to = { ...this.rig.goal };
    const from: CameraPose = { x: to.x - 260, z: to.z + 420, yaw: to.yaw - 1.25, pitch: 1.3, dist: 2300 };
    this.rig.setPose(from, true);
    this.intro = { t: 0, from, to, set: { ...this.rig.goal } };
    ui.intro.value = true;
  }

  /** One frame of the fly-in. Any camera input by the player ends it where it is. */
  private flyIntro(dt: number): void {
    const f = this.intro;
    if (!f) return;
    const g = this.rig.goal;
    const s = f.set;
    if (Math.abs(g.x - s.x) + Math.abs(g.z - s.z) > 0.01 || Math.abs(g.dist - s.dist) > 0.01 || Math.abs(g.yaw - s.yaw) + Math.abs(g.pitch - s.pitch) > 1e-5) {
      this.intro = null;
      ui.intro.value = false;
      return;
    }
    f.t = Math.min(1, f.t + dt / INTRO_SECONDS);
    // Ease in and out; the distance shrinks evenly in proportion, so the descent feels steady.
    const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
    const lerp = (a: number, b: number): number => a + (b - a) * e;
    const pose: CameraPose = {
      x: lerp(f.from.x, f.to.x),
      z: lerp(f.from.z, f.to.z),
      yaw: lerp(f.from.yaw, f.to.yaw),
      pitch: lerp(f.from.pitch, f.to.pitch),
      dist: Math.exp(lerp(Math.log(f.from.dist), Math.log(f.to.dist))),
    };
    this.rig.setPose(pose, true);
    f.set = { ...this.rig.goal };
    if (f.t >= 1) {
      this.intro = null;
      ui.intro.value = false;
    }
  }

  private driveHudTimer = 0;
  /** Undo: the city as it was before each of the last few building commands. */
  private undoing = false;
  private readonly undoStack: Array<{ state: GameState; at: number; label: string; disasters: number }> = [];

  /** Keeps a copy of the city before a building command, so it can be taken back. */
  private snapshotFor(cmd: Command): void {
    if (this.options.shots || ui.council.value) return;
    const label = UNDO_LABEL[cmd.type];
    if (!label) return;
    this.undoStack.push({ state: cloneState(this.sim.state), at: performance.now(), label, disasters: this.sim.state.hazards?.seq ?? 0 });
    if (this.undoStack.length > UNDO_DEPTH) this.undoStack.shift();
  }

  /** Takes back the last building command: the city, and the money spent, as they were. */
  undo(): void {
    const s = this.sim.state;
    const last = this.undoStack[this.undoStack.length - 1];
    if (!last) return;
    if (s.hazards?.active || (s.hazards?.seq ?? 0) !== last.disasters) {
      this.undoStack.length = 0;
      ui.undo.value = null;
      this.tools.toast('A disaster has happened since: nothing to undo.', 'bad');
      return;
    }
    this.undoStack.pop();
    this.undoing = true;
    const tool = ui.tool.value;
    const zoneMode = ui.zoneMode.value;
    const speed = s.speed;
    last.state.speed = speed;
    this.loadState(last.state);
    this.undoing = false;
    // Loading a city puts the tools away; a player undoing wants to carry on with theirs.
    if (tool !== 'none') this.tools.select(tool);
    if (zoneMode !== ui.zoneMode.value) this.tools.setZoneMode(zoneMode);
    this.tools.toast(`Undone: ${last.label}`, 'ok');
    ui.undo.value = this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }
  private tourTipped = false;
  /** The challenge being played, when it started, what it began with, scheduled disasters done. */
  private challenge: { c: Challenge; tick: number; start: ChallengeStart; fired: number } | null = null;
  private startingChallenge = false;

  private startChallenge(id: string): void {
    const c = CHALLENGES.find((x) => x.id === id);
    if (!c || this.drive?.active) return;
    ui.showMenu.value = false;
    ui.challengeResult.value = null;
    this.tools.toast(`Preparing "${c.title}"…`, 'info');
    // Keep the player's own city first (a challenge replaces what is on screen).
    const keep = this.challenge ? Promise.resolve(true) : this.saveTo('autosave');
    void keep.then(() => {
      setTimeout(() => {
        const state = c.setup((Math.random() * 1e9) | 0);
        this.startingChallenge = true;
        this.loadState(state);
        this.startingChallenge = false;
        const s = this.sim.state;
        let built = 0;
        for (const b of s.buildings) if (b && b.kind === 0 && b.progress >= 1) built++;
        this.challenge = { c, tick: s.tick, start: { buildings: built, funds: s.funds }, fired: 0 };
        this.sim.apply({ type: 'setSpeed', speed: 1 });
        if (built > 0) this.rig.setPose({ x: 1320, z: 640, dist: 780, pitch: 0.85 }, true);
        this.tools.toast(`${c.title}: ${c.brief}`, 'ok');
        this.hudTimer = 1;
      }, 30);
    });
  }

  /** Each HUD tick: scheduled disasters, the score, and the end. */
  private stepChallenge(): void {
    const ch = this.challenge;
    if (!ch) {
      if (ui.challenge.value) ui.challenge.value = null;
      return;
    }
    const s = this.sim.state;
    const hours = (s.tick - ch.tick) / TICKS_PER_HOUR;
    const plan = ch.c.hazards ?? [];
    const next = plan[ch.fired];
    if (next && hours >= next[0] && !s.hazards?.active) {
      if (this.sim.apply({ type: 'triggerHazard', kind: next[1], severity: next[2] }).ok) ch.fired++;
    }
    const st = ch.c.judge(s, ch.start, hours);
    ui.challenge.value = { id: ch.c.id, title: ch.c.title, line: st.line, progress: st.progress, hoursLeft: Math.max(0, ch.c.hours - hours) };
    if (!st.result) return;
    recordStars(ch.c.id, st.result.stars);
    ui.challengeStars.value = bestStars();
    ui.challengeResult.value = { id: ch.c.id, title: ch.c.title, stars: st.result.stars, text: st.result.text };
    this.challenge = null;
    ui.challenge.value = null;
    this.sim.apply({ type: 'setSpeed', speed: 0 });
    this.audio.play(st.result.stars > 0 ? 'notify' : 'error');
    if (st.result.stars >= 3) portalHappy();
  }

  private endChallenge(next: 'again' | 'back' | 'stay'): void {
    const r = ui.challengeResult.value;
    ui.challengeResult.value = null;
    if (next === 'again' && r) return this.startChallenge(r.id);
    if (next === 'back') void this.loadFrom('autosave');
    else this.sim.apply({ type: 'setSpeed', speed: 1 });
  }
  /** Set by "Save picture": the next rendered frame is captured. */
  private photoPending = false;

  setPhoto(on: boolean): void {
    if (on && (ui.council.value || this.drive?.active)) return;
    if (on) this.tools.select('none');
    ui.photo.value = on;
  }

  savePhoto(): void {
    this.photoPending = true;
  }

  /** Captures the frame just drawn, signs it with the city's name, and downloads it. */
  private capturePhoto(): void {
    this.photoPending = false;
    const src = this.canvas;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const g = out.getContext('2d');
    if (!g) return;
    g.drawImage(src, 0, 0);
    const s = this.sim.state;
    const k = out.height / 900;
    const pad = 28 * k;
    g.fillStyle = 'rgba(10, 14, 20, 0.55)';
    g.fillRect(0, out.height - 74 * k, out.width, 74 * k);
    g.fillStyle = '#ffb454';
    g.font = `700 ${26 * k}px Inter, system-ui, sans-serif`;
    g.fillText(s.cityName, pad, out.height - 38 * k);
    g.fillStyle = '#eef2f5';
    g.font = `500 ${15 * k}px Inter, system-ui, sans-serif`;
    g.fillText(`${s.stats.population.toLocaleString('en-US')} residents · ${ui.dateLabel.value} · built in Lumenport`, pad, out.height - 16 * k);
    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${s.cityName.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'city'}-lumenport.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      this.audio.play('cash');
    }, 'image/png');
  }
  /** First-visit frame-rate check: seconds measured and frames counted, or done. */
  private perfProbe: { t: number; frames: number; target: number } | null = { t: 0, frames: 0, target: 0 };

  /**
   * On a first visit, if the default graphics run slowly on this computer (under 28
   * frames a second over ten seconds of play), drop to battery saver and say so. A player
   * who has chosen a setting keeps it.
   */
  private probePerformance(dt: number): void {
    const p = this.perfProbe;
    if (!p) return;
    if (this.options.shots || qualityChosen() || this.quality.id === 'saver') {
      this.perfProbe = null;
      return;
    }
    if (!this.ready || ui.loading.value !== null || ui.intro.value || document.visibilityState !== 'visible') return;
    p.t += dt;
    p.frames++;
    p.target += this.targetFps;
    if (p.t < 10) return;
    const fps = p.frames / p.t;
    // The loop paces itself (30 fps when idle), so compare with what it was aiming for.
    const aim = p.target / p.frames;
    this.perfProbe = null;
    if (fps >= Math.min(28, aim * 0.8)) return;
    this.applyQuality('saver', true);
    this.tools.toast(`Graphics set to Battery saver for smoother play (${Math.round(fps)} fps before). Change it in Menu > Graphics.`, 'info');
  }
  /** The largest population this visit has seen, for "new buildings unlocked". */
  private popSeen = -1;
  private unlockTimer: ReturnType<typeof setTimeout> | undefined;

  /** Announces buildings the city has just grown big enough for. */
  private checkUnlocks(population: number): void {
    const s = this.sim.state;
    if (this.popSeen < 0 || s.sandbox || s.unlockAll) {
      this.popSeen = population;
      return;
    }
    if (population <= this.popSeen) return;
    const names: string[] = [];
    for (const f of Object.values(FACILITIES)) {
      const need = f.minPopulation;
      if (need && need > this.popSeen && need <= population) names.push(f.name);
    }
    this.popSeen = population;
    if (names.length === 0 || this.options.shots) return;
    ui.unlocked.value = { names };
    this.audio.play('notify');
    clearTimeout(this.unlockTimer);
    this.unlockTimer = setTimeout(() => (ui.unlocked.value = null), 7000);
  }

  /** Once, when there is a town to see: tell the player about the city tour. */
  private tipTour(): void {
    if (this.tourTipped) return;
    this.tourTipped = true;
    try {
      if (localStorage.getItem('metropolis.tip.tour') === '1') return;
      localStorage.setItem('metropolis.tip.tour', '1');
    } catch {
      // Without storage the tip simply shows each visit.
    }
    this.tools.toast('Your town is taking shape: press T (or Tour, top right) to drive through it.', 'ok');
  }

  /** The portal's SDK is ready (or absent): follow its mute switch, offer the last city. */
  portalReady(): void {
    portalMute((m) => actions.setMuted(m));
    void this.ads.start();
    void this.offerResume();
  }

  /**
   * "Continue your city?": a returning player is offered their last city, from the
   * portal's save slot or this browser's autosave (a signed-in player's cloud city, found
   * later, replaces the offer).
   */
  private async offerResume(): Promise<void> {
    if (this.options.shots) return;
    actions.resumeCity = () => void this.resumeCity();
    const meta = portalActive() ? portalGet(PORTAL_META) : null;
    if (meta) {
      try {
        const m = JSON.parse(meta) as SaveMeta;
        if (m.population > 0 || m.tick > 0) {
          ui.resume.value = { ...m, source: 'portal' };
          return;
        }
      } catch {
        // A damaged note: fall through to the browser's own autosave.
      }
    }
    await this.refreshSaves();
    const local = ui.saves.value.filter((m) => m.tick > 1200).sort((a, b) => b.savedAt - a.savedAt)[0];
    if (local && !ui.resume.value) ui.resume.value = { ...local, source: 'local' };
  }

  private async resumeCity(): Promise<void> {
    const r = ui.resume.value;
    ui.resume.value = null;
    if (!r) return;
    if (r.source === 'cloud' || r.source === undefined) return actions.cloudLoad(r.slot);
    if (r.source === 'local') return this.loadFrom(r.slot);
    const text = portalGet(PORTAL_CITY);
    const state = text ? await decodeCity(text) : 'Nothing saved';
    if (typeof state === 'string') {
      this.tools.toast(`Could not load the city: ${state}`, 'bad');
      return;
    }
    this.loadState(state);
  }

  /** The autosave: this browser, and the portal's slot on a portal build. */
  private async autosave(): Promise<void> {
    // During a challenge the autosave keeps the player's own city.
    if (this.challenge || ui.challengeResult.value) return;
    await this.saveTo('autosave');
    if (!portalActive()) return;
    try {
      const s = this.sim.state;
      portalSet(PORTAL_CITY, await encodeCity(s));
      portalSet(PORTAL_META, JSON.stringify(metaOf('portal', s, Date.now())));
    } catch (err) {
      console.warn('[portal save]', err);
    }
  }

  /** Starts the city tour on the street nearest the view, or ends it where the car is. */
  toggleTour(): void {
    if (this.drive.active) {
      this.drive.exit();
      ui.drive.value = null;
      this.rig.setPose({ x: this.drive.x, z: this.drive.z, dist: 180, pitch: 0.75 }, false);
      return;
    }
    if (ui.council.value || this.cinematic?.phase !== 'off') return;
    const why = this.drive.enter(this.rig.pose.x, this.rig.pose.z);
    if (why) {
      this.tools.toast(why, 'bad');
      return;
    }
    this.tools.select('none');
    ui.showBudget.value = false;
    ui.showMenu.value = false;
    ui.drive.value = { kmh: 0, street: '', view: this.drive.view, auto: this.drive.auto, blocked: false };
  }

  /** The Ask box: the developers' test codes are handled here, everything else by the assistant. */
  private async ask(q: string): Promise<void> {
    const code = await cheatAction(q);
    if (!code) return this.assistant.ask(q);
    let text = '';
    switch (code.kind) {
      case 'money':
        this.sim.state.funds += code.amount;
        ui.funds.value = Math.floor(this.sim.state.funds);
        text = `Test code accepted: $${code.amount.toLocaleString('en-US')} added to the treasury.`;
        break;
      case 'alongRoad':
        unlockAlongRoad();
        ui.alongRoad.value = true;
        this.tools.setZoneMode('road');
        text = 'Test code accepted: "Along road" zoning is unlocked in this browser. Pick a zone and drag along a road.';
        break;
      case 'unlockAll':
        this.sim.apply({ type: 'unlockAll' });
        text = 'Test code accepted: every building can now be placed in this city, whatever its size.';
        break;
      case 'hazard': {
        const r = this.sim.apply({ type: 'triggerHazard', kind: code.hazard, severity: 0.85 });
        text = r.ok ? `Test code accepted: ${HAZARD_NAMES[code.hazard].toLowerCase()} incoming. Watch the alert at the top of the screen.` : `Test code recognised, but: ${r.reason ?? 'not now'}.`;
        break;
      }
      case 'stopHazard': {
        const r = this.sim.apply({ type: 'cancelHazard' });
        ui.hazard.value = null;
        text = r.ok ? 'Test code accepted: all clear.' : 'Test code recognised: nothing is happening right now.';
        break;
      }
    }
    const a = ui.assistant.value;
    ui.assistant.value = { ...a, messages: [...a.messages, { id: Date.now(), role: 'assistant' as const, text, source: 'code' }].slice(-30) };
  }

  setCamera(pose: Partial<CameraPose>, instant = true): void {
    this.rig.setPose(pose, instant);
  }

  private onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    // While the council sits, the city is paused and only Escape (close) applies.
    if (ui.council.value) {
      if (e.code === 'Escape') this.closeCouncil();
      // The AI inspector can be opened at any point of a meeting.
      else if (e.code === 'KeyI' && !e.metaKey && !e.ctrlKey) actions.toggleInspector();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !this.drive?.active) {
      e.preventDefault();
      this.undo();
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    // Driving: the car has its own keys (see drive.ts); these few run the tour.
    if (this.drive?.active) {
      if (e.code === 'Escape' || e.code === 'KeyT') this.toggleTour();
      else if (e.code === 'KeyC') this.drive.toggleView();
      else if (e.code === 'KeyP') this.drive.toggleAuto();
      else if (e.code === 'Space') e.preventDefault();
      return;
    }
    if (ui.photo.value) {
      if (e.code === 'KeyH' || e.code === 'Escape') this.setPhoto(false);
      else if (e.code === 'Enter') this.savePhoto();
      return;
    }
    switch (e.code) {
      case 'KeyH':
        this.setPhoto(true);
        break;
      case 'KeyT':
        this.toggleTour();
        break;
      case 'Space': {
        e.preventDefault();
        const s = this.sim.state.speed;
        this.sim.apply({ type: 'setSpeed', speed: s === 0 ? 1 : 0 });
        break;
      }
      case 'Digit1':
        this.sim.apply({ type: 'setSpeed', speed: 1 });
        break;
      case 'Digit2':
        this.sim.apply({ type: 'setSpeed', speed: 2 });
        break;
      case 'Digit3':
        this.sim.apply({ type: 'setSpeed', speed: 3 });
        break;
      case 'KeyM':
        ui.showMenu.value = !ui.showMenu.value;
        if (ui.showMenu.value) void this.refreshSaves();
        break;
      case 'KeyV':
        ui.showViews.value = !ui.showViews.value;
        break;
      case 'KeyB':
        ui.showBudget.value = !ui.showBudget.value;
        break;
      case 'KeyI':
        actions.toggleInspector();
        break;
      case 'Backquote':
        ui.showDev.value = !ui.showDev.value;
        break;
    }
  };

  private onActivity = (): void => {
    this.lastInput = performance.now();
  };

  /** Switches the graphics preset. */
  applyQuality(id: QualityId, remember: boolean): void {
    const q = QUALITY[id];
    this.quality = q;
    ui.quality.value = id;
    if (remember) saveQuality(id);
    // Screenshot runs keep the settings they were tuned with.
    if (this.options.shots) return;
    this.engine.setQuality(q.maxDpr, q.ao);
    this.shadows.setMapSize(q.shadowMap);
    this.chamber?.setAo(q.ao);
    this.shadowDirty = true;
    this.onResize();
  }

  /** How many frames per second the current moment needs. */
  private pickFps(now: number): number {
    if (this.options.shots || !this.ready) return 60;
    const q = this.quality;
    if (!document.hasFocus()) return Math.min(15, q.idleFps);
    const cine = this.cinematic.phase === 'enter' || this.cinematic.phase === 'exit';
    if (cine || now - this.lastInput < 1500 || now - this.lastMove < 600) return q.activeFps;
    // A paused city with nothing moving needs only enough frames for water and trees.
    if (this.sim.state.speed === 0 && !this.cinematic.inside) return Math.min(20, q.idleFps);
    return q.idleFps;
  }

  private onResize = (): void => {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.rig.resize(w / h);
    this.engine.resize();
    this.chamber?.resize(w, h);
  };

  /** Founds the town hall if the city has none (new cities and saves from before it existed). */
  ensureTownHall(): boolean {
    const s = this.sim.state;
    let ok = s.buildings.some((b) => b && b.kind === FacilityKind.TownHall);
    if (!ok) ok = this.sim.apply({ type: 'foundTownHall' }).ok;
    this.doors.attach(townHallOf(s.buildings));
    return ok;
  }

  /** Calls the council on an issue: the walk into the town hall, then the briefing. */
  convene(issueKey: string): boolean {
    this.tools.select('none');
    this.council.convene(issueKey);
    const v = ui.council.value;
    if (!v || v.issue.key !== issueKey) return false;
    if (this.cinematic.phase !== 'off') return true;
    const chamber = this.ensureChamber();
    const seat = (id: keyof typeof MINISTER_BY_ID) => {
      const m = MINISTER_BY_ID[id];
      return { id, name: m.name, role: m.short, color: m.color, looks: m.looks };
    };
    chamber.setCast(
      this.sim.state.cityName,
      { id: 'chief', name: CHIEF_SECRETARY.name, role: CHIEF_SECRETARY.title, color: CHIEF_SECRETARY.color, looks: CHIEF_SECRETARY.looks },
      v.seats.map((x) => seat(x.id)),
    );
    // Compile the chamber's shaders during the approach so the cut inside does not stall.
    void this.engine.renderer.compileAsync(chamber.scene, chamber.camera).catch(() => {});
    const hall = townHallOf(this.sim.state.buildings);
    const p = this.rig.pose;
    this.cinematic.enter(hall ? doorFrame(hall) : null, this.rig.camera, this.lookTmp.set(p.x, this.rig.focusY, p.z));
    return true;
  }

  closeCouncil(): void {
    this.council.close();
    this.cinematic.exit();
  }

  private ensureChamber(): Chamber {
    if (!this.chamber) {
      this.chamber = new Chamber(this.engine.renderer);
      this.chamber.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    }
    return this.chamber;
  }

  private onCinePhase(p: CinePhase): void {
    // Back out of the town hall after a meeting: a natural break, where a portal may show
    // a midgame ad (it decides how often).
    if (p === 'off' && ui.cinema.value === 'leaving') void this.ads?.midgame();
    ui.cinema.value = p === 'off' ? 'off' : p === 'exit' ? 'leaving' : this.cinematic.inside || p === 'inside' ? 'inside' : 'approach';
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    // Skip display refreshes the moment does not need (60 Hz and 120 Hz screens alike).
    this.targetFps = this.pickFps(now);
    if (now - this.lastFrame < 1000 / this.targetFps - 3) return;
    this.lastFrame = now;
    this.step(now);
  };

  /** One frame: advance the sim by whole ticks, then update and draw the view. */
  private step(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const state = this.sim.state;

    const t0 = performance.now();
    this.acc += dt * 1000 * SPEED_FACTOR[state.speed];
    let ticks = 0;
    while (this.acc >= TICK_MS && ticks < MAX_TICKS_PER_FRAME) {
      this.sim.tick();
      this.acc -= TICK_MS;
      ticks++;
    }
    if (ticks === MAX_TICKS_PER_FRAME) this.acc = 0; // fell behind: drop the backlog
    this.simMs = performance.now() - t0;

    // During the walk into the town hall the cinematic drives the camera.
    const cine = this.cinematic?.update(dt, this.rig.camera) ?? false;
    const inside = this.cinematic?.inside ?? false;
    const before = this.rig.pose;
    const driving = !cine && (this.drive?.active ?? false);
    if (driving) {
      // The car drives the camera. The rig follows it so shadows, trees and people are
      // fitted around the car.
      const hud = this.drive.update(dt, this.rig.camera, this.atmosphere.night);
      this.rig.pose.x = this.drive.x;
      this.rig.pose.z = this.drive.z;
      this.rig.pose.dist = 60;
      this.rig.goal.x = this.drive.x;
      this.rig.goal.z = this.drive.z;
      this.rig.focusY = this.drive.y;
      this.driveHudTimer -= dt;
      if (this.driveHudTimer <= 0) {
        this.driveHudTimer = 0.1;
        ui.drive.value = hud;
      }
      this.shadowDirty = true;
    } else if (!cine) {
      this.input?.update(dt);
      this.flyIntro(dt);
      const bx = before.x;
      const bz = before.z;
      const byaw = before.yaw;
      const bdist = before.dist;
      const bpitch = before.pitch;
      this.rig.update(dt);
      const moved =
        Math.abs(before.x - bx) + Math.abs(before.z - bz) > 0.01 ||
        Math.abs(before.yaw - byaw) + Math.abs(before.pitch - bpitch) > 1e-4 ||
        Math.abs(before.dist - bdist) > 0.01;
      this.tools?.update(dt, moved);
      if (moved) this.lastMove = now;
    }
    this.preview?.update(dt, before.dist);
    if (this.overlay) {
      this.overlay.update(dt);
      this.overlayTimer += dt;
      if (this.overlayTimer > 1 && this.overlay.id !== 'none') {
        this.overlayTimer = 0;
        this.overlay.refresh(this.sim);
      }
    }
    const cam = this.rig.camera;
    this.camPos.copy(cam.position);
    this.advanceClock(dt);
    // Traffic follows the clock the player sees: rush hours at 9:00 and 18:00.
    this.sim.traffic.hour = this.simHour();
    this.council?.update(dt);
    // The season's sky and weather. Scripted runs keep the plain sky unless they set one.
    let sky = this.heldSky ?? (this.options.shots ? null : skyAt(this.sim.state.tick, this.sim.state.seed, Math.min(1, this.acc / TICK_MS)));
    // A flood or a cyclone brings its own rain and dark sky.
    this.hazards?.update(dt, state.speed === 0 ? 1 : Math.min(1, this.acc / TICK_MS), this.rig.pose.dist);
    const stormRain = this.hazards?.rain ?? 0;
    if (stormRain > 0) {
      const base = sky ?? skyAt(this.sim.state.tick, this.sim.state.seed);
      const storm = this.hazards.storm;
      sky = { ...base, rain: Math.max(base.rain, stormRain), overcast: Math.max(base.overcast, stormRain * 0.85, storm), wet: Math.max(base.wet, stormRain) };
    }
    if (this.hazards?.renderer.busy) this.shadowDirty = true;
    this.atmosphere.setSky(sky);
    this.rain ??= new Rain(this.engine.scene);
    this.rain.update(this.lookTmp.set(this.rig.pose.x, this.rig.focusY, this.rig.pose.z), this.rig.pose.dist, cine ? 0 : (sky?.rain ?? 0), 1 - this.atmosphere.night, dt);
    this.atmosphere.update(cam, dt);
    this.roads?.setNight(this.atmosphere.night);
    const viewDist = cine ? this.cinematic.focusDist : this.rig.pose.dist;
    if (this.shadows.update(cam, this.atmosphere.lightDir, cine ? this.cinematic.lookY : this.rig.focusY, viewDist)) this.shadowDirty = true;
    // The sun creeps across the sky: redraw shadows once it has moved a fraction of a degree.
    if (this.shadowDir.angleTo(this.atmosphere.lightDir) > 0.003) {
      this.shadowDir.copy(this.atmosphere.lightDir);
      this.shadowDirty = true;
    }
    // Cars only cast shadows close up, where they can be seen; then the map follows them.
    const carShadows = viewDist < 320 && this.sim.traffic.count > 0;
    if (carShadows !== this.carShadows) {
      this.carShadows = carShadows;
      this.vehicles?.setCastShadow(carShadows);
      this.shadowDirty = true;
    }
    if (carShadows && state.speed > 0) this.shadowDirty = true;
    this.engine.renderer.shadowMap.needsUpdate = this.shadowDirty;
    this.shadowDirty = false;
    this.trees?.updateLod(this.camPos);
    this.roads?.update();
    this.buildings?.update();
    // While paused the cars sit at their last tick position.
    this.vehicles?.update(this.sim.traffic, state.speed === 0 ? 1 : Math.min(1, this.acc / TICK_MS), this.atmosphere.night);
    this.metro?.update(dt * Math.min(state.speed, 2), this.atmosphere.night);
    this.planes ??= new Planes(this.engine.scene);
    this.planes.update(state, state.speed === 0 ? 1 : Math.min(1, this.acc / TICK_MS));
    // Birds by day (not at night, in storms or in scripted screenshots).
    this.birds ??= new Birds(this.engine.scene);
    this.birds.update({ x: this.rig.pose.x, z: this.rig.pose.z }, this.rig.focusY, dt * Math.min(1, SPEED_FACTOR[state.speed]), this.options.shots || cine || this.atmosphere.night > 0.55 || (sky?.rain ?? 0) > 0.5);
    // Giant wheels turn at game speed and light up at night.
    this.wheels ??= new GiantWheels(this.engine.scene);
    this.wheels.sync(state.buildings);
    this.wheels.update(dt * SPEED_FACTOR[state.speed], this.atmosphere.night);
    // People on the pavements, near the camera only. They walk at game speed.
    this.people ??= new Pedestrians(this.engine.scene);
    if (!cine) this.people.update(this.sim, { x: this.rig.pose.x, z: this.rig.pose.z }, this.rig.pose.dist, this.simHour(), sky?.rain ?? 0, dt * SPEED_FACTOR[state.speed]);
    if (inside && this.chamber) {
      const v = ui.council.value;
      const thinking = new Set<string>();
      const silent = new Set<string>();
      if (v) {
        for (const s of v.seats) {
          if (s.state === 'thinking') thinking.add(s.id);
          else if (s.state === 'silent') silent.add(s.id);
        }
        if (v.chief === 'thinking') thinking.add('chief');
      }
      this.chamber.setState({ speaker: v?.speaking?.who ?? null, speechKey: v?.speaking?.key ?? null, thinking, silent });
      this.chamber.setNight(this.atmosphere.night);
      this.chamber.update(dt);
      this.engine.renderer.shadowMap.needsUpdate = true;
      this.chamber.render(dt);
      // Back outside, the city's map has to be drawn again.
      this.shadowDirty = true;
    } else {
      this.engine.render(dt);
      // Read the picture straight after drawing it, before the browser clears the canvas.
      if (this.photoPending) this.capturePhoto();
    }
    this.frameCount++;

    this.audio.update(dt, { dist: this.rig.pose.dist, population: state.stats.population, night: this.atmosphere.night, paused: state.speed === 0, rain: sky?.rain ?? 0 });
    this.adaptResolution(dt);
    if (!this.options.shots && this.ready) {
      this.cloudTimer += dt;
      if (this.cloudTimer > 300) {
        this.cloudTimer = 0;
        void this.cloudAutosave();
      }
      this.autosaveTimer += dt;
      if (this.autosaveTimer > 90) {
        this.autosaveTimer = 0;
        void this.autosave();
      }
    }

    this.updateHud(dt);
    this.probePerformance(dt);
  }

  private updateHud(dt: number): void {
    const state = this.sim.state;
    const d = dateOf(state.tick);
    if (d.totalDays !== this.lastDay) {
      this.lastDay = d.totalDays;
      ui.dateLabel.value = `${MONTH_NAMES[d.month]} ${d.year}`;
      ui.season.value = SEASONS[d.season]!.id;
    }
    this.hudTimer += dt;
    if (this.hudTimer >= 0.25) {
      this.hudTimer = 0;
      const st = state.stats;
      ui.funds.value = Math.floor(state.funds);
      ui.population.value = st.population;
      if (st.population >= SIGNIN_NUDGE_POPULATION) this.nudgeSignIn();
      if (st.population >= 300 && !this.options.shots) this.tipTour();
      this.checkUnlocks(st.population);
      this.stepChallenge();
      this.ads?.refresh();
      const ruins = state.hazards?.ruins ?? [];
      ui.rubble.value = ruins.length ? { lots: ruins.length, cost: rubbleCost(ruins) } : null;
      ui.demand.value = [st.demand[1], st.demand[2], st.demand[3]];
      ui.budget.value = cityBudget(state, emptyReport(), st);
      ui.tax.value = [state.tax[1], state.tax[2], state.tax[3]];
      ui.loans.value = state.loans.slice();
      const credit = creditView(state);
      ui.loanOffers.value = LOAN_TIERS.map((_, i) => loanOffer(i, credit));
      ui.power.value = [st.powerSupply, st.powerDemand];
      ui.water.value = [st.waterSupply, st.waterDemand];
      ui.sandbox.value = state.sandbox;
      ui.happiness.value = st.happiness;
      const hr = this.simHour();
      ui.clock.value = `${String(Math.floor(hr)).padStart(2, '0')}:${String(Math.floor((hr % 1) * 60)).padStart(2, '0')}`;
      ui.isNight.value = this.atmosphere.night > 0.5;
      const w = this.heldWeather ?? this.sim.weather;
      const season = SEASONS.find((x) => x.id === w.season)!;
      ui.weather.value = { season: w.season, name: season.name, english: season.english, temperature: w.temperature, rain: w.rain, mist: w.mist, effect: SEASON_SPECS[w.season].effect };
      ui.alerts.value = this.alerts();
      const g = currentGoal(state);
      if (g) {
        const [now, target] = g.progress(state);
        ui.goal.value = { id: g.id, index: state.goalsDone ?? 0, total: GOALS.length, title: g.title, hint: g.hint, now: Math.min(now, target), target, reward: state.sandbox ? 0 : g.reward };
      } else ui.goal.value = null;
      ui.inspect.value = this.inspectId >= 0 ? this.describe(this.inspectId) : null;
      this.hazards?.hud();
      // Portals want to know when the player is actually playing.
      portalPlaying(this.ready && ui.loading.value === null && !ui.intro.value && state.speed > 0 && !ui.showMenu.value && !ui.council.value);
    }
    this.fpsFrames++;
    this.fpsTime += dt;
    this.frameMs = this.frameMs * 0.9 + dt * 1000 * 0.1;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
      if (ui.showDev.value) {
        const s = this.engine.stats;
        ui.devText.value =
          `${this.fps.toFixed(0)} fps  ${this.frameMs.toFixed(1)} ms\n` +
          `draws ${s.drawCalls}  tris ${(s.triangles / 1000).toFixed(0)}k\n` +
          `geo ${s.geometries}  tex ${s.textures}\n` +
          `sim ${this.simMs.toFixed(2)} ms  trees ${this.trees?.count ?? 0}\n` +
          `buildings ${this.buildings?.buildingCount ?? 0}  cars ${this.sim.traffic.count}\n` +
          `shadow texel ${this.shadows.texel.toFixed(2)} m  dpr ${this.engine.pixelRatio.toFixed(2)}`;
      }
    }
  }

  /** Installs a whole new game state (new city or a loaded one). */
  loadState(state: GameState): void {
    this.sim.replaceState(state);
  }

  /** Points every renderer at the new state and rebuilds what it draws. */
  private onStateReplaced(): void {
    const s = this.sim.state;
    this.terrain.setHeights(s.heights, s.seed);
    this.water.setHeights(s.heights, s.seed);
    this.trees.setSource(s.trees, s.heights);
    this.roads.setSource(s);
    this.buildings.setSource(s.buildings);
    this.zones.setSource(s.zone);
    this.tools.select('none');
    this.inspectId = -1;
    this.lastDay = -1;
    this.hudTimer = 1;
    ui.cityName.value = s.cityName;
    ui.speed.value = s.speed;
    if (this.overlay.id !== 'none') this.overlay.refresh(this.sim);
    if (!this.options.shots) this.ensureTownHall();
    else this.doors.attach(townHallOf(s.buildings));
    this.metro.rebuild(s);
  }

  private async saveTo(slot: string): Promise<boolean> {
    try {
      const copy = cloneState(this.sim.state);
      await saves.put(metaOf(slot, copy, Date.now()), copy);
      await this.refreshSaves();
      return true;
    } catch (err) {
      console.warn('[save]', err);
      return false;
    }
  }

  private async loadFrom(slot: string): Promise<void> {
    try {
      const raw = await saves.get(slot);
      const state = raw ? validateState(raw) : 'Nothing is saved in that slot';
      if (typeof state === 'string') {
        ui.menuNote.value = state;
        this.audio.play('error');
        return;
      }
      this.loadState(state);
      ui.menuNote.value = 'City loaded.';
    } catch (err) {
      console.warn('[load]', err);
      ui.menuNote.value = 'Could not load: storage is unavailable.';
    }
  }

  /**
   * Suggests signing in, at a moment it is worth it: the city has grown, or the player has
   * just saved in this browser. Never while signed in, never in screenshot runs, and a
   * player who says "not now" twice is not asked again.
   */
  private nudgeSignIn(): void {
    if (!ui.account.value.enabled || ui.account.value.email || this.options.shots || ui.signinNudge.value || this.challenge) return;
    if (this.nudgeShown || nudgeDismissals() >= 2) return;
    this.nudgeShown = true;
    ui.signinNudge.value = true;
  }

  /** Accounts and cloud saves (Supabase), when this build is configured for them. */
  private setUpAccounts(): void {
    if (!cloudEnabled() || this.options.shots) return;
    ui.account.value = { ...ui.account.value, enabled: true };
    const note = (text: string): void => {
      ui.account.value = { ...ui.account.value, busy: false, note: text };
    };
    actions.signIn = (email) => {
      ui.account.value = { ...ui.account.value, busy: true, note: '' };
      void signInWithEmail(email).then((err) => note(err ?? `Check ${email}: the sign-in link is in your inbox.`));
    };
    actions.signInGoogle = () => void signInWithGoogle().then((err) => err && note(err));
    actions.signOut = () => void signOut();
    actions.cloudSave = (slot) => {
      if (!this.account) return;
      ui.account.value = { ...ui.account.value, busy: true };
      void cloudSaves
        .put(slot, cloneState(this.sim.state), this.account.id)
        .then(() => (note('Saved to your account.'), this.refreshCloud()))
        .catch((e: Error) => note(`Could not save to your account: ${e.message}`));
    };
    actions.cloudLoad = (slot) => {
      ui.account.value = { ...ui.account.value, busy: true };
      ui.resume.value = null;
      void cloudSaves
        .get(slot)
        .then((raw) => {
          const state = raw ? validateState(raw) : 'Nothing is saved in that slot';
          if (typeof state === 'string') return note(state);
          this.loadState(state);
          this.cloudTick = state.tick;
          note('City loaded from your account.');
        })
        .catch((e: Error) => note(`Could not load from your account: ${e.message}`));
    };
    void watchAccount((a, event) => {
      this.account = a;
      ui.account.value = { ...ui.account.value, email: a?.email ?? null, busy: false };
      if (!a) {
        ui.cloudSaves.value = [];
        ui.resume.value = null;
        return;
      }
      void this.refreshCloud().then(() => {
        // Once per visit, offer the latest cloud city: "continue where you left off".
        if (this.resumeOffered || (event !== 'SIGNED_IN' && event !== 'INITIAL_SESSION')) return;
        this.resumeOffered = true;
        ui.resume.value = ui.cloudSaves.value[0] ?? null;
      });
    });
    // Leaving the page: one last cloud autosave, best effort.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.cloudAutosave();
    });
  }

  private async refreshCloud(): Promise<void> {
    try {
      ui.cloudSaves.value = await cloudSaves.list();
    } catch (err) {
      console.warn('[cloud]', err);
    }
  }

  /** Keeps the signed-in player's cloud autosave current, when the city has moved on. */
  private async cloudAutosave(): Promise<void> {
    const s = this.sim.state;
    if (!this.account || s.tick === this.cloudTick || s.stats.population === 0 && s.roads.edges.length === 0) return;
    this.cloudTick = s.tick;
    try {
      await cloudSaves.put('cloud-auto', cloneState(s), this.account.id);
      await this.refreshCloud();
    } catch (err) {
      console.warn('[cloud autosave]', err);
    }
  }

  private async refreshSaves(): Promise<void> {
    try {
      ui.saves.value = await saves.list();
    } catch {
      ui.saves.value = [];
    }
  }

  /** Lowers the render resolution when frames run long and raises it again when there is headroom. */
  private adaptResolution(dt: number): void {
    if (this.options.shots) return;
    const e = this.engine;
    const cap = e.maxPixelRatio;
    this.resCooldown = Math.max(0, this.resCooldown - dt);
    // Slow means late against the frame rate the loop is aiming for.
    if (dt > 1.25 / this.targetFps + 0.002) this.slowFrames++;
    else this.slowFrames = Math.max(0, this.slowFrames - 2);
    if (this.targetFps >= 60 && this.frameMs < 17.5) this.fastSeconds += dt;
    else this.fastSeconds = 0;
    if (this.slowFrames > 45 && e.pixelRatio > 0.75) {
      e.pixelRatio = Math.max(0.75, e.pixelRatio - 0.25);
      e.resize();
      this.slowFrames = 0;
      this.fastSeconds = 0;
      this.resCooldown = 30;
    } else if (this.fastSeconds > 8 && this.resCooldown === 0 && e.pixelRatio < cap) {
      e.pixelRatio = Math.min(cap, e.pixelRatio + 0.25);
      e.resize();
      this.fastSeconds = 0;
    }
  }

  /**
   * The time of day in the city, from the simulation's own clock: the one the calendar,
   * the budget and the rush hour run on. It moves smoothly between ticks and stops when
   * the game is paused. A scripted run can hold it at a fixed hour.
   */
  simHour(): number {
    return this.heldHour ?? dateOf(this.sim.state.tick, Math.min(1, this.acc / TICK_MS)).hour;
  }

  /**
   * Moves the sky. In auto mode it shows the city's real time of day. The Day and Night
   * modes pin the light at 14:30 or 22:00 for players who want to build in daylight; the
   * clock and the traffic keep their real time either way. Changes glide, so a jump (a
   * loaded city, a mode switch) sweeps the sun across instead of snapping.
   */
  private advanceClock(dt: number): void {
    const atmo = this.atmosphere;
    const mode = ui.timeMode.value;
    if (this.clockHeld) return;
    const target = mode === 'auto' ? this.simHour() : mode === 'day' ? 14.5 : 22;
    let d = target - atmo.hour;
    if (d > 12) d -= 24;
    if (d < -12) d += 24;
    const step = dt * 6;
    atmo.hour = Math.abs(d) <= step ? target : (atmo.hour + Math.sign(d) * step + 24) % 24;
  }

  /** Shows a given sky and weather instead of the calendar's (for screenshots), or null to follow the calendar. */
  setSky(sky: Sky | null, weather: Weather | null = null): void {
    this.heldSky = sky;
    this.heldWeather = sky ? weather : null;
  }

  /** Jumps to a time of day and holds the clock there (used by the screenshot runs). */
  setTime(hour: number): void {
    this.clockHeld = true;
    this.heldHour = ((hour % 24) + 24) % 24;
    this.atmosphere.setHour(hour);
  }

  /** The inspect panel's contents for one building, or null if it no longer exists. */
  private describe(id: number): import('../ui/store').InspectData | null {
    const s = this.sim.state;
    const b = s.buildings[id];
    if (!b) {
      this.inspectId = -1;
      return null;
    }
    const f = this.sim.fields;
    const k = (b.y + (b.h >> 1)) * MAP + b.x + (b.w >> 1);
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    const rows: import('../ui/store').InspectData['rows'] = [];
    let title: string;
    let subtitle: string;
    if (b.kind !== 0) {
      const spec = FACILITIES[b.kind]!;
      title = spec.name;
      subtitle = b.progress < 1 ? 'Under construction' : spec.blurb;
      if (spec.power > 0) rows.push(['Output', `${spec.power} MW`]);
      if (spec.water > 0) rows.push(['Output', `${spec.water.toLocaleString('en-US')} water`]);
      if (spec.service !== Service.None) rows.push(['Reach', `${spec.radius * CELL} m`]);
      rows.push(['Upkeep', `$${spec.upkeep} / hour`]);
      if (b.kind === FacilityKind.BusStop && b.progress >= 1) {
        const line = this.sim.busLines.findIndex((l) => l.stops.includes(b.id));
        const l = this.sim.busLines[line];
        rows.push(l ? ['Bus line', `Line ${line + 1}: ${l.stops.length} stops, ${l.buses} bus${l.buses > 1 ? 'es' : ''}`, 'good'] : ['Bus line', 'Not served: place another stop on connected roads', 'bad']);
      }
      if (b.kind === FacilityKind.Airport && b.progress >= 1) {
        const flights = Planes.flightsPerHour(this.sim.state.stats.population);
        rows.push(['Flights', `${flights} an hour`], ['Earns', `$${cityBudget(this.sim.state).airport.toLocaleString('en-US')} / hour`, 'good']);
      }
    } else {
      const t = zoneType(b.zone);
      const cap = capacityOf(b);
      title = `${ZONE_NAMES[t]} building`;
      subtitle = b.progress < 1 ? `Under construction (stage ${stageOf(b.progress) + 1} of 4)` : `${DENSITY_NAMES[zoneDensity(b.zone)]} density, level ${b.level}`;
      rows.push([t === ZoneType.Residential ? 'Residents' : 'Workers', `${b.pop} / ${cap}`]);
      if (b.progress >= 1) {
        rows.push(['Power', b.flags & POWERED ? 'Connected' : 'No power', b.flags & POWERED ? 'good' : 'bad']);
        rows.push(['Water', b.flags & WATERED ? 'Connected' : 'No water', b.flags & WATERED ? 'good' : 'bad']);
      }
      if (t === ZoneType.Residential && b.progress >= 1) rows.push(['Happiness', pct(f.happiness[k]!), f.happiness[k]! >= 0.5 ? 'good' : 'bad']);
    }
    rows.push(['Land value', pct(f.landValue[k]!)]);
    rows.push(['Pollution', pct(f.pollution[k]!), f.pollution[k]! > 0.3 ? 'bad' : undefined]);
    rows.push(['Crime', pct(Math.min(1, f.crime[k]! * 2.2)), f.crime[k]! > 0.15 ? 'bad' : undefined]);
    return { title, subtitle, rows };
  }

  /** Short messages about what is holding the city back, most important first. */
  private alerts(): string[] {
    return cityAlerts(this.sim);
  }

  /** The tool in the player's hand, in words, for the assistant. */
  private toolLabel(): string {
    const t = ui.tool.value;
    if (t === 'road') return ui.roadType.value === 1 ? 'Avenue tool' : 'Street tool';
    if (t === 'zone') return ui.zoneType.value === 0 ? 'De-zone tool' : `Zone tool (${['', 'Homes', 'Shops', 'Industry'][ui.zoneType.value]}, density ${ui.zoneDensity.value})`;
    if (t === 'place') return `Placing a ${FACILITIES[ui.facility.value]?.name ?? 'facility'}`;
    if (t === 'bulldoze') return 'Bulldozer';
    return 'none';
  }

  /** Numbers for the dev overlay and automated performance checks. */
  stats(): { fps: number; frameMs: number; drawCalls: number; triangles: number; simMs: number; gpu: string; trees: number; cars: number } {
    const s = this.engine.stats;
    return {
      fps: this.fps,
      frameMs: this.frameMs,
      drawCalls: s.drawCalls,
      triangles: s.triangles,
      simMs: this.simMs,
      gpu: this.engine.gpuName,
      trees: this.trees?.count ?? 0,
      cars: this.sim.traffic.count,
    };
  }
}

/** A city this big is worth keeping: suggest signing in. */
const SIGNIN_NUDGE_POPULATION = 300;

/** The opening: the loading screen stays up at least this long, then the camera flies in. */
const INTRO_MIN_MS = 2800;
const INTRO_SECONDS = 4.2;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
