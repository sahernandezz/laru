/**
 * Laru as a desktop app, for macOS, Windows and Linux. It starts Laru's service (or finds the one running), shows it in
 * its own window already signed in, puts `laru` on the PATH for agents when asked, and, on a Mac, updates itself once
 * nothing runs (elsewhere it says a new version is out and where). The service is Laru's, as with `laru open`: the app
 * runs Laru's CLI with its own binary as Node, and the service goes on while agents use it.
 */
import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { execFile } from 'node:child_process';
import { createWriteStream, existsSync, mkdtempSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { addToPath, install, onWinPath, profileLine, script, where, winDir, winPathCommand } from './cli-install.ts';
import { atWorkspace, homeOf, openRuns, openService, recordApp, signIn, stopService, whenFree, type Api, type Laru, type Open, type Service } from './service.ts';
import { servicePath, shellPathKept } from './shellenv.ts';
import { check, installWhenFree, type Release } from './updates.ts';

const run = promisify(execFile);
const mac = process.platform === 'darwin';
/** The app speaks the language of the system: Spanish, else English. */
const say = (es: string, en: string) => (app.getLocale().toLowerCase().startsWith('es') ? es : en);
const here = () => (mac ? say('este Mac', 'this Mac') : say('este equipo', 'this computer'));

/** Laru itself: inside the app once packed (its resources' laru), the repository while developing. */
const root = app.isPackaged ? join(process.resourcesPath, 'laru') : fileURLToPath(new URL('../../../', import.meta.url));
const cli = join(root, 'apps/cli/bin/laru.js');
/**
 * The app's icon, from its own files: Windows' taskbar and Linux show a window's (on Windows the app's built-in one is
 * Electron's while `pnpm desktop` runs it, and its button showed Electron's logo); macOS shows the app's in its Dock.
 */
const icon = join(app.getAppPath(), 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

let laru: Laru, service: Service | undefined, api: Api | undefined, win: BrowserWindow | undefined, quitting = false;
/** The person's PATH as their terminal has it, asked once. */
let personPath: Promise<string | undefined> | undefined;
const thePath = () => (personPath ??= shellPathKept(homeOf(process.env)));

const listOpen = async (): Promise<Open[]> => openRuns((api ??= await signIn(service!.url)));
const describe = (o: Open) => `${o.kind === 'session' ? say('Sesión', 'Session') : 'Run'} #${o.id} · ${o.workspace}${o.title ? ` · ${o.title}` : ''}`;

/** `laru open` from inside a workspace launches the app with `--workspace=<id>`: its page is the one the window opens. */
const workspaceIn = (argv: string[]) => argv.find((a) => a.startsWith('--workspace='))?.slice('--workspace='.length) || undefined;
let wanted = workspaceIn(process.argv);

if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', (_e, argv) => {
  const id = workspaceIn(argv);
  // the window already signed in: its cookie opens the workspace's page; before it exists, the first load takes it
  if (id && service && win && !win.isDestroyed()) void win.loadURL(`http://127.0.0.1:${service.port}/w/${encodeURIComponent(id)}/`);
  else if (id) wanted = id;
  show();
});
// Windows groups a window under its app's id, Electron's until it is named: the taskbar showed it as Electron
if (process.platform === 'win32') app.setAppUserModelId('com.sahernandezz.laru');
app.setAboutPanelOptions({ applicationName: 'Laru', applicationVersion: app.getVersion(), website: 'https://github.com/sahernandezz/laru', copyright: '@sahernandezz' });

/**
 * What the window lets the system open: a web page or a mail, in the person's own browser or mail app. Never a file, a
 * share or another app's link (file:, smb:, a custom scheme): a page of the app under test, a mail it sent or a log can
 * carry one, and the system would run whatever handles it.
 */
const outside = (url: string) => { if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url); };

/** The window: the service and nothing else. Another address opens in the person's browser. */
function show(): void {
  if (!service) return;
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  const origin = `http://127.0.0.1:${service.port}`, own = (url: string) => url === origin || url.startsWith(`${origin}/`);
  const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'persist:laru' };
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 900, minHeight: 600, title: 'Laru', backgroundColor: '#0d1620', show: false, webPreferences, ...(mac ? {} : { icon }) });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (own(url)) return { action: 'allow', overrideBrowserWindowOptions: { webPreferences } };
    outside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!own(url)) { e.preventDefault(); outside(url); } });
  win.once('ready-to-show', () => win?.show());
  // the address carries the token: the service answers with the session's cookie and the page without it
  void win.loadURL(atWorkspace(service.url, wanted));
  wanted = undefined;
}

/**
 * Monitoring mode, only on purpose: a dialog says what it does (Cancel is its default), then the service restarts
 * measuring itself for 15 minutes, once no run or session is open. Every page shows it, and it ends on its own.
 */
async function monitorMode(): Promise<void> {
  const folder = join(homeOf(laru.env), 'monitor').replace(homedir(), '~');
  const { response } = await dialog.showMessageBox({
    type: 'warning', buttons: [say('Reiniciar en modo monitoreo', 'Restart in monitoring mode'), say('Cancelar', 'Cancel')], defaultId: 1, cancelId: 1,
    message: say('¿Reiniciar Laru en modo monitoreo?', 'Restart Laru in monitoring mode?'),
    detail: say(
      `Solo sirve para diagnosticar un Laru lento. Durante 15 minutos el servicio mide su propio rendimiento (peticiones, bloqueos, procesos, memoria y un perfil de CPU) y al terminar deja un informe en ${folder}. Cada página lo muestra mientras dure, con un botón para terminarlo antes. El servicio se reinicia cuando no haya runs ni sesiones abiertos.`,
      `Only for diagnosing a slow Laru. For 15 minutes the service measures its own performance (requests, stalls, processes, memory and a CPU profile) and, when it ends, leaves a report in ${folder}. Every page shows it while it lasts, with a button to end it sooner. The service restarts once no run or session is open.`,
    ),
  });
  if (response !== 0) return;
  await whenFree(listOpen, { onWait: (o) => win?.setTitle(Array.isArray(o) ? say(`Laru · se reinicia cuando acaben ${o.length}`, `Laru · restarts when ${o.length} end`) : 'Laru') });
  await stopService(laru);
  try { await serve(15); }
  catch (e) { dialog.showErrorBox(say('No arrancó en modo monitoreo', 'Monitoring mode did not start'), (e as Error).message); await serve(); }
  win?.setTitle('Laru');
}

/** Starts the service, or takes the one running; the window follows it. `monitor`: a new one, measuring itself that many minutes. */
async function serve(monitor?: number): Promise<void> {
  service = await openService(laru, { monitor });
  api = undefined;
  if (win && !win.isDestroyed()) void win.loadURL(service.url);
}

/**
 * A service the app did not start, of another version (an older install, `laru open` from a copy of the repository):
 * the window shows it as it is, and the app offers its own version in its place once nothing runs.
 */
async function adopt(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: [say('Cambiarlo', 'Switch'), say('Dejar el que está', 'Keep it')], defaultId: 0, cancelId: 1,
    message: say(`Laru ${service!.version} ya está en marcha en ${here()}`, `Laru ${service!.version} is already running on ${here()}`),
    detail: say(`No lo arrancó la app. ¿Lo cambio por el de la app, ${app.getVersion()}, en cuanto no haya runs ni sesiones abiertos?`, `The app did not start it. Switch it for the app's own, ${app.getVersion()}, once no run or session is open?`),
  });
  if (response !== 0) return;
  await whenFree(listOpen, { onWait: (o) => win?.setTitle(Array.isArray(o) ? say(`Laru · cambia de versión cuando acaben ${o.length}`, `Laru · switches version when ${o.length} end`) : 'Laru') });
  await stopService(laru);
  await serve();
  win?.setTitle('Laru');
}

/** `laru` for agents and new terminals: over the app's own, over another one only with a yes, and on the PATH. */
async function installCommand(): Promise<void> {
  if (process.platform === 'win32') return installWindowsCommand();
  const shellName = process.env.SHELL || (mac ? '/bin/zsh' : '/bin/bash'), w = where((await thePath()) ?? '', homedir());
  if (w.replaces) {
    const { response } = await dialog.showMessageBox({
      type: 'question', buttons: [say('Sustituirlo', 'Replace it'), say('Cancelar', 'Cancel')], defaultId: 0, cancelId: 1,
      message: say(`Ya hay un comando laru en ${w.replaces}`, `There is a laru command in ${w.replaces} already`),
      detail: say('Es de otra instalación de Laru. ¿Lo sustituyo por el de la app?', 'It belongs to another install of Laru. Replace it with the app\'s?'),
    });
    if (response !== 0) return;
  }
  try { install(w.at, script(process.execPath, cli)); }
  catch (e) { dialog.showErrorBox(say('No se pudo instalar el comando laru', 'The laru command could not be installed'), (e as Error).message); return; }
  if (w.onPath) { await dialog.showMessageBox({ type: 'info', message: say(`Instalado en ${w.at}`, `Installed in ${w.at}`), detail: say('Los agentes y las terminales nuevas ya lo encuentran.', 'Agents and new terminals find it now.') }); return; }
  const p = profileLine(shellName, homedir(), dirname(w.at));
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: [say('Añadirlo', 'Add it'), say('Ahora no', 'Not now')], defaultId: 0, cancelId: 1,
    message: say(`Instalado en ${w.at}, que tu PATH no incluye`, `Installed in ${w.at}, which your PATH does not include`),
    detail: say(`¿Añado esta línea a ${p.file}?\n\n${p.line}`, `Add this line to ${p.file}?\n\n${p.line}`),
  });
  if (response === 0) addToPath(p);
}

/** On Windows: `laru.cmd` in the app's own folder, and that folder first on the person's PATH with a yes. */
async function installWindowsCommand(): Promise<void> {
  const dir = winDir(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')), at = join(dir, 'laru.cmd');
  try { install(at, script(process.execPath, cli)); }
  catch (e) { dialog.showErrorBox(say('No se pudo instalar el comando laru', 'The laru command could not be installed'), (e as Error).message); return; }
  if (onWinPath(process.env.PATH ?? '', dir)) { await dialog.showMessageBox({ type: 'info', message: say(`Instalado en ${at}`, `Installed in ${at}`), detail: say('Los agentes y las terminales nuevas ya lo encuentran.', 'Agents and new terminals find it now.') }); return; }
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: [say('Añadirlo', 'Add it'), say('Ahora no', 'Not now')], defaultId: 0, cancelId: 1,
    message: say(`Instalado en ${at}, que tu PATH no incluye`, `Installed in ${at}, which your PATH does not include`),
    detail: say(`¿Pongo ${dir} el primero en tu PATH de usuario? Lo verán las terminales y los agentes que abras después.`, `Put ${dir} first on your user PATH? Terminals and agents opened afterwards will see it.`),
  });
  if (response !== 0) return;
  try { await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', winPathCommand(dir)]); }
  catch (e) { dialog.showErrorBox(say('No se pudo cambiar el PATH', 'The PATH could not be changed'), (e as Error).message); }
}

/** The new app, downloaded and checked: whole, of the version the release says. */
async function download(r: Release): Promise<string> {
  const dir = mkdtempSync(join(app.getPath('temp'), 'laru-update-')), zip = join(dir, r.app!.name);
  const res = await fetch(r.app!.url);
  if (!res.ok || !res.body) throw new Error(`${r.app!.url}: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(zip));
  if (r.app!.size && statSync(zip).size !== r.app!.size) throw new Error(say('La descarga no llegó entera.', 'The download did not arrive whole.'));
  await run('ditto', ['-x', '-k', zip, dir]);
  const next = join(dir, 'Laru.app');
  // Known limit: no signature to check while the app is unsigned (HTTPS from GitHub is all); codesign --verify once it is
  const { stdout } = await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(next, 'Contents/Info.plist')]);
  if (stdout.trim() !== r.version) throw new Error(say(`La descarga es Laru ${stdout.trim()}, no ${r.version}.`, `The download is Laru ${stdout.trim()}, not ${r.version}.`));
  return next;
}

/** The new app in this one's place: this one set aside first, and put back if the new one cannot go in. */
async function swap(next: string): Promise<void> {
  const here = join(process.execPath, '../../..'), old = `${here}.old`;
  await run('mv', [here, old]);
  try { await run('mv', [next, here]); } catch (e) { await run('mv', [old, here]); throw e; }
  await shell.trashItem(old).catch(() => undefined);
}

const offered = new Set<string>();
/** A newer Laru: on a Mac its app, installed once nothing runs; elsewhere, or with no app for this system, its page. */
async function updates(asked: boolean): Promise<void> {
  let r: Release | undefined;
  try { r = await check(app.getVersion(), process.arch); }
  catch (e) { if (asked) dialog.showErrorBox(say('No se pudo buscar actualizaciones', 'Could not look for updates'), (e as Error).message); return; }
  if (!r) { if (asked) await dialog.showMessageBox({ type: 'info', message: say(`Laru ${app.getVersion()} es la versión más nueva`, `Laru ${app.getVersion()} is the newest version`) }); return; }
  if (!asked && offered.has(r.version)) return;
  offered.add(r.version);
  const title = say(`Laru ${r.version} está disponible`, `Laru ${r.version} is available`);
  if (!r.app || !mac) {
    const detail = r.app ? say('Descarga la app de su página y ábrela en lugar de esta.', 'Download the app from its page and open it instead of this one.') : say(`Esta versión no trae la app para ${here()}.`, `This release carries no app for ${here()}.`);
    const { response } = await dialog.showMessageBox({ type: 'info', buttons: [say('Ver la versión', 'See the release'), say('Más tarde', 'Later')], defaultId: 0, cancelId: 1, message: title, detail });
    if (response === 0) outside(r.page);
    return;
  }
  if (!app.isPackaged) return;
  const { response } = await dialog.showMessageBox({ type: 'info', buttons: [say('Actualizar', 'Update'), say('Más tarde', 'Later')], defaultId: 0, cancelId: 1, message: title, detail: say('Se descarga ahora y se instala en cuanto no haya runs ni sesiones abiertos.', 'It downloads now and installs once no run or session is open.') });
  if (response !== 0) return;
  try {
    await installWhenFree({
      fetchApp: () => download(r), open: listOpen, stop: () => stopService(laru), swap,
      relaunch: () => { quitting = true; app.relaunch(); app.exit(0); },
      onWait: (o) => win?.setTitle(Array.isArray(o) ? say(`Laru · se actualiza cuando acaben ${o.length}`, `Laru · updates when ${o.length} end`) : 'Laru'),
    });
  } catch (e) { win?.setTitle('Laru'); dialog.showErrorBox(say('No se pudo actualizar Laru', 'Laru could not be updated'), (e as Error).message); }
}

/** A step back or forward in the window's history, as a browser's buttons take it; the page has its own buttons too. */
function step(back: boolean): void {
  const h = BrowserWindow.getFocusedWindow()?.webContents.navigationHistory;
  if (back ? h?.canGoBack() : h?.canGoForward()) { if (back) h!.goBack(); else h!.goForward(); }
}

function menu(): void {
  const view: MenuItemConstructorOptions[] = [{ role: 'reload', label: say('Recargar', 'Reload') }, { role: 'resetZoom', label: say('Tamaño real', 'Actual size') }, { role: 'zoomIn', label: say('Ampliar', 'Zoom in') }, { role: 'zoomOut', label: say('Reducir', 'Zoom out') }, { type: 'separator' }, { role: 'togglefullscreen', label: say('Pantalla completa', 'Full screen') }];
  if (!app.isPackaged) view.push({ role: 'toggleDevTools' });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Laru', submenu: [
      { role: 'about', label: say('Acerca de Laru', 'About Laru') },
      { type: 'separator' },
      { label: say('Instalar el comando laru…', 'Install the laru command…'), click: () => void installCommand() },
      { label: say('Buscar actualizaciones…', 'Check for updates…'), click: () => void updates(true) },
      { type: 'separator' },
      // hiding is the Mac's alone
      ...(mac ? [{ role: 'hide', label: say('Ocultar Laru', 'Hide Laru') }, { role: 'hideOthers', label: say('Ocultar otros', 'Hide others') }, { role: 'unhide', label: say('Mostrar todo', 'Show all') }, { type: 'separator' }] as MenuItemConstructorOptions[] : []),
      { role: 'quit', label: say('Salir de Laru', 'Quit Laru') },
    ] },
    { role: 'editMenu', label: say('Edición', 'Edit') },
    { label: say('Ver', 'View'), submenu: view },
    // the keys of the browsers: ⌘[ and ⌘] on a Mac, Alt+← and Alt+→ elsewhere
    { label: say('Ir', 'Go'), submenu: [
      { label: say('Atrás', 'Back'), accelerator: mac ? 'Cmd+[' : 'Alt+Left', click: () => step(true) },
      { label: say('Adelante', 'Forward'), accelerator: mac ? 'Cmd+]' : 'Alt+Right', click: () => step(false) },
    ] },
    { role: 'windowMenu', label: say('Ventana', 'Window') },
    { role: 'help', label: say('Ayuda', 'Help'), submenu: [
      { label: say('Laru en GitHub', 'Laru on GitHub'), click: () => void shell.openExternal('https://github.com/sahernandezz/laru') },
      { type: 'separator' },
      { label: say('Reiniciar en modo monitoreo…', 'Restart in monitoring mode…'), click: () => void monitorMode() },
    ] },
  ]));
}

/**
 * Quitting stops the service the app started, never one it found running, and never under an open run or session
 * without a word: the person waits for them, leaves the service running, or stays.
 */
app.on('before-quit', (e) => {
  if (quitting || !service?.started) return;
  e.preventDefault();
  void (async () => {
    const open = await listOpen().catch((): Open[] => []);
    if (open.length) {
      const { response } = await dialog.showMessageBox({
        type: 'question', buttons: [say('Esperar y salir', 'Wait, then quit'), say('Salir y dejarlo en marcha', 'Quit, leave it running'), say('Cancelar', 'Cancel')], defaultId: 0, cancelId: 2,
        message: say(`Hay ${open.length} en marcha en el servicio de Laru`, `${open.length} running in Laru's service`),
        detail: open.map(describe).join('\n'),
      });
      // staying brings the window back: on Windows and Linux, closing it was what asked to quit
      if (response === 2) { show(); return; }
      if (response === 1) { quitting = true; app.quit(); return; }
      if (win && !win.isDestroyed()) win.hide();
      await whenFree(listOpen);
    }
    await stopService(laru).catch(() => undefined);
    quitting = true;
    app.quit();
  })();
});

// macOS keeps an app without windows: the service goes on for the agents, and the Dock brings the window back. On
// Windows and Linux closing the window quits, as their apps do (asking first when something runs)
app.on('window-all-closed', () => { if (!mac) app.quit(); });
app.on('activate', () => show());

app.whenReady().then(async () => {
  // Electron's own binary (pnpm desktop) has Electron's icon in the Dock; the packed app has Laru's
  if (mac && !app.isPackaged) app.dock?.setIcon(icon);
  // where this app is, for `laru open` to launch it instead of printing an address (the default way to open Laru)
  if (app.isPackaged) recordApp(homeOf(process.env), process.execPath, app.getVersion());
  menu();
  const path = servicePath(await thePath(), existsSync);
  laru = { node: process.execPath, cli, env: path ? { ...process.env, PATH: path } : { ...process.env } };
  try { await serve(); }
  catch (e) { dialog.showErrorBox(say('Laru no pudo arrancar su servicio', 'Laru could not start its service'), (e as Error).message); app.exit(1); return; }
  show();
  if (!service!.started && service!.version && service!.version !== app.getVersion()) void adopt();
  setTimeout(() => void updates(false), 10_000);
  setInterval(() => void updates(false), 6 * 3600_000);
});
