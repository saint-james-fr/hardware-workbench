import './styles.css';
import './theme.css';
import './embed/embed.css';
import { applyEmbedClasses, guardEmbedFileShortcuts, sanitizeEmbedUrl } from './embed/mode';
import { loadFonts } from './fonts';
import { nextPaint, paintChrome, startLoading, webglAvailable } from './loading';
import { parseDeskUrl } from './shared/urls';
import { startTheme } from './ui/theme';

function start(): void {
  startTheme();
  const loading = startLoading();
  // Canvas text (part labels, the scope and meter faces) is drawn during boot, so the fonts must be in first.
  if (!webglAvailable()) loading.fail('3d');
  else
    void loadFonts()
      // Let the loader's animations reach the screen before building the desk keeps the page busy.
      .then(nextPaint)
      .then(() => import('./boot'))
      // Opening a circuit from its page: the loader stays until it's in, so the last one doesn't flash first.
      .then((boot) => boot.ready)
      .then(() => document.documentElement.classList.remove('opening'))
      .then(
        () => loading.done(),
        (error: unknown) => {
          console.error(error);
          loading.fail('load');
        },
      );
}

begin();

function begin(): void {
  // Embedded workspace desk: classes are already added by desk/index.html before first paint; this
  // keeps direct/early calls consistent, strips ?panel=locks and disables file save/open shortcuts.
  applyEmbedClasses();
  sanitizeEmbedUrl();
  guardEmbedFileShortcuts();
  // Opening a circuit from its page: the last one's name mustn't show while it comes in.
  if (parseDeskUrl(location.search, location.hash).opening) document.documentElement.classList.add('opening');
  paintChrome();
  // The parts panel and wire colour don't need the desk: they show while it loads.
  void import('./ui/early').then((m) => m.paintEarly());
  start();
}
