// The app itself. main.ts loads the fonts first and only then imports this, because canvas text is drawn
// as the scene is built.
import { SceneSync } from './app/scene-sync';
import { Simulation } from './app/simulation';
import { Store } from './app/store';
import { benchDoc } from './app/bench';
import { runStressTest } from './app/stress';
import { Tools } from './app/tools/tools';
import { installDeskBridge } from './embed/bridge';
import { cleanupEmbedChrome } from './embed/mode';
import { UI } from './ui/ui';
import { readSetting } from './ui/settings';
import { DebugOverlay } from './view/debug-overlay';
import { View } from './view/view';

const canvas = document.querySelector<HTMLCanvasElement>('#viewport')!;
const view = new View(canvas, { low: readSetting('wireQuality') === 'fast' });
// Under the loader until the circuit is in and its shaders are compiled (view.warmUp).
view.hold();
const store = new Store();
const sync = new SceneSync(view, store);
const sim = new Simulation(store, sync, view);
const tools = new Tools(view, store, sync, sim, canvas);
const ui = new UI(store, tools, view, sync, sim);
cleanupEmbedChrome();
// On a phone a circuit opens seen from straight above, as in the app: the easiest view to work in there.
view.fit(sync.boardsBox(), false, document.documentElement.classList.contains('phone') || undefined);

/**
 * Settles once a circuit asked for in the address is on the desk (straight away when none is) and the
 * shaders for what's there are compiled, so the desk shows ready to draw.
 */
export const ready = ui.opened.then(() => view.warmUp());
// A project load can unhide the project context bar; clean the embedded chrome again once it lands.
void ready.then(
  () => cleanupEmbedChrome(),
  () => cleanupEmbedChrome(),
);

const debugOverlay = new DebugOverlay(view, store, sync);
const hwbDesk = installDeskBridge({ store, tools, view, sync, overlay: debugOverlay, sim, ready });

// Handy from the browser console while developing.
Object.assign(window, {
  bb: {
    view,
    store,
    sync,
    sim,
    tools,
    ui,
    stress: () => runStressTest(store, sync, view),
    benchDoc,
    debugOverlay,
    hwbDesk,
  },
});
