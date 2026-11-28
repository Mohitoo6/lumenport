import '@fontsource-variable/inter';
import './ui/hud.css';
import { Game } from './game/Game';
import { installDebugApi } from './game/debugApi';
import { mountHud } from './ui/Hud';
import { ui } from './ui/store';
import { initPortal, portalLoaded } from './platform/portal';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('scene') as HTMLCanvasElement;
if (params.has('shots')) document.body.classList.add('shots');
mountHud(document.getElementById('hud')!);
// On a portal build the portal's SDK loads alongside the game (and never holds it up).
const portal = initPortal();

Game.create(canvas, {
  seed: Number(params.get('seed') ?? 1337),
  shots: params.has('shots'),
  council: params.get('council') ?? undefined,
  dev: import.meta.env.DEV || params.has('dev'),
})
  .then(async (game) => {
    installDebugApi(game);
    await portal;
    portalLoaded();
    game.portalReady();
  })
  .catch((err: unknown) => {
    console.error(err);
    ui.loading.value = `Could not start: ${err instanceof Error ? err.message : String(err)}`;
  });
