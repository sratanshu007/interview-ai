import { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, session, shell, systemPreferences } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { startBackend } from '../server/app';
import type { Backend } from '../server/app';
import { log, setLogSink } from '../server/logger';
import { loadOrCreateMasterKey } from '../server/security/vault';
import type { BootConfig, MicAccess, WindowMode, WindowState } from '../shared/ipc';

const SCHEME = 'app';
const APP_ORIGIN = `${SCHEME}://interviewai`;
const DEV_URL = process.env.VITE_DEV_SERVER_URL ?? '';
const IS_DEV = !!DEV_URL && !app.isPackaged;

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const COMPACT = { width: 440, height: 720 };
const EXPANDED = { width: 1280, height: 820 };

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

// Strict CSP for the packaged app. Hugging Face hosts are only for the one-time Whisper model download.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:* https://huggingface.co https://*.huggingface.co https://*.hf.co",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

let backend: Backend | null = null;
let boot: BootConfig | null = null;
let win: BrowserWindow | null = null;
let mode: WindowMode = 'compact';
let alwaysOnTop = true;
let opacity = 1;

// ------------------------------------------------------------------ persistence
interface SavedState {
  mode: WindowMode;
  alwaysOnTop: boolean;
  opacity: number;
  bounds: Partial<Record<WindowMode, { x: number; y: number; width: number; height: number }>>;
}
let saved: SavedState = { mode: 'compact', alwaysOnTop: true, opacity: 1, bounds: {} };
const statePath = () => join(app.getPath('userData'), 'window-state.json');

function loadState(): void {
  try {
    const raw = JSON.parse(readFileSync(statePath(), 'utf8')) as Partial<SavedState>;
    saved = {
      mode: raw.mode === 'expanded' ? 'expanded' : 'compact',
      alwaysOnTop: raw.alwaysOnTop !== false,
      opacity: typeof raw.opacity === 'number' ? Math.min(1, Math.max(0.5, raw.opacity)) : 1,
      bounds: raw.bounds ?? {},
    };
  } catch {
    /* first run */
  }
  mode = saved.mode;
  alwaysOnTop = saved.alwaysOnTop;
  opacity = saved.opacity;
}

function saveState(): void {
  try {
    if (win && !win.isDestroyed() && !win.isMinimized()) saved.bounds[mode] = win.getBounds();
    saved.mode = mode;
    saved.alwaysOnTop = alwaysOnTop;
    saved.opacity = opacity;
    writeFileSync(statePath(), JSON.stringify(saved));
  } catch {
    /* non-fatal */
  }
}

// ---------------------------------------------------------------------- helpers
const winState = (): WindowState => ({ mode, alwaysOnTop, opacity });

function trustedSender(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  return url.startsWith(APP_ORIGIN + '/') || url === APP_ORIGIN || (IS_DEV && url.startsWith(DEV_URL));
}

function applyMode(next: WindowMode): void {
  if (!win) return;
  saveState();
  mode = next;
  const size = next === 'compact' ? COMPACT : EXPANDED;
  win.setMinimumSize(next === 'compact' ? 380 : 960, next === 'compact' ? 520 : 640);
  const prev = saved.bounds[next];
  if (prev) win.setBounds(prev);
  else {
    win.setSize(size.width, size.height);
    win.center();
  }
  // The compact panel floats above other windows; the dashboard is a normal window.
  win.setAlwaysOnTop(next === 'compact' ? alwaysOnTop : false);
}

function createWindow(): void {
  const size = mode === 'compact' ? COMPACT : EXPANDED;
  const b = saved.bounds[mode];
  win = new BrowserWindow({
    width: b?.width ?? size.width,
    height: b?.height ?? size.height,
    x: b?.x,
    y: b?.y,
    minWidth: mode === 'compact' ? 380 : 960,
    minHeight: mode === 'compact' ? 520 : 640,
    frame: false, // custom title bar in the renderer
    backgroundColor: '#0b0d14',
    title: 'InterviewAI',
    icon: join(__dirname, '../../build/icon.png'),
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  // NOTE: the window is deliberately NOT hidden from screen capture (no setContentProtection).
  // InterviewAI never tries to evade screen sharing or proctoring software.
  win.setOpacity(opacity);
  win.setAlwaysOnTop(mode === 'compact' ? alwaysOnTop : false);
  win.once('ready-to-show', () => win?.show());
  win.on('close', saveState);
  win.on('closed', () => (win = null));

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!(url.startsWith(APP_ORIGIN) || (IS_DEV && url.startsWith(DEV_URL)))) {
      e.preventDefault();
      openExternalSafe(url);
    }
  });

  void win.loadURL(IS_DEV ? DEV_URL : `${APP_ORIGIN}/index.html`);
}

function openExternalSafe(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    void shell.openExternal(u.toString());
    return true;
  } catch {
    return false;
  }
}

function registerAppProtocol(): void {
  const root = resolve(__dirname, '../renderer');
  protocol.handle(SCHEME, async (req) => {
    const url = new URL(req.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = normalize(join(root, rel));
    if (file !== root && !file.startsWith(root + sep)) return new Response('Forbidden', { status: 403 });
    if (!existsSync(file) || !statSync(file).isFile()) return new Response('Not found', { status: 404 });
    const body = await readFile(file);
    const headers: Record<string, string> = {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
    return new Response(new Uint8Array(body), { status: 200, headers });
  });
}

function configureSessionSecurity(): void {
  const ses = session.defaultSession;
  const isAppOrigin = (origin: string) => origin === APP_ORIGIN || (IS_DEV && origin.startsWith(DEV_URL));
  // Only the microphone (audio only) and clipboard writes are ever granted - never camera, screen, etc.
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = new URL(wc.getURL() || 'about:blank').origin;
    if (permission === 'media') {
      const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      return callback(isAppOrigin(origin) && types.length > 0 && types.every((t) => t === 'audio'));
    }
    callback(permission === 'clipboard-sanitized-write' && isAppOrigin(origin));
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    if (permission === 'media') return isAppOrigin(origin);
    return permission === 'clipboard-sanitized-write' && isAppOrigin(origin);
  });
  // Screen / window capture is not something this app ever does.
  ses.setDisplayMediaRequestHandler((_req, callback) => callback({}));
}

function micStatus(): MicAccess {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    try {
      const s = systemPreferences.getMediaAccessStatus('microphone');
      return s === 'granted' || s === 'denied' || s === 'restricted' || s === 'not-determined' ? s : 'unknown';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

function registerIpc(): void {
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) => {
    ipcMain.handle(channel, (e, ...args) => {
      if (!trustedSender(e)) throw new Error('Untrusted sender');
      return fn(...(args as A));
    });
  };

  handle('app:boot', () => boot);
  handle('win:getState', () => winState());
  handle('win:setMode', (m: WindowMode) => {
    applyMode(m === 'expanded' ? 'expanded' : 'compact');
    return winState();
  });
  handle('win:setAlwaysOnTop', (on: boolean) => {
    alwaysOnTop = !!on;
    if (mode === 'compact') win?.setAlwaysOnTop(alwaysOnTop);
    saveState();
    return winState();
  });
  handle('win:setOpacity', (o: number) => {
    opacity = Math.min(1, Math.max(0.5, Number(o) || 1));
    win?.setOpacity(opacity);
    saveState();
    return winState();
  });
  handle('win:minimize', () => win?.minimize());
  handle('win:close', () => win?.close());

  handle('mic:status', () => micStatus());
  handle('mic:requestAccess', async (): Promise<MicAccess> => {
    if (process.platform === 'darwin') {
      try {
        const ok = await systemPreferences.askForMediaAccess('microphone');
        return ok ? 'granted' : 'denied';
      } catch {
        return 'unknown';
      }
    }
    return micStatus();
  });

  handle('file:saveText', async (suggestedName: string, content: string) => {
    if (typeof content !== 'string' || content.length > 5_000_000) throw new Error('Invalid content');
    const safeName = String(suggestedName).replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'export.md';
    const r = await dialog.showSaveDialog(win!, { defaultPath: safeName, filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, content, 'utf8');
    return r.filePath;
  });
  handle('shell:openExternal', (url: string) => openExternalSafe(String(url)));
  handle('shell:openDataDir', () => shell.openPath(app.getPath('userData')).then(() => undefined));
}

async function start(): Promise<void> {
  const dataDir = app.getPath('userData');
  mkdirSync(join(dataDir, 'logs'), { recursive: true });
  const logFile = join(dataDir, 'logs', 'interviewai.log');
  setLogSink((line) => {
    try {
      appendFileSync(logFile, line + '\n');
    } catch {
      /* ignore */
    }
  });
  loadState();

  const mk = loadOrCreateMasterKey(dataDir, safeStorage);
  const token = randomBytes(32).toString('hex');
  const origins = [APP_ORIGIN];
  if (IS_DEV) origins.push(new URL(DEV_URL).origin);
  backend = await startBackend({ dataDir, masterKey: mk.key, keyKind: mk.kind, token, allowedOrigins: origins, version: app.getVersion() });
  boot = { port: backend.port, token, version: app.getVersion(), platform: process.platform, encryption: mk.kind, dataDir };

  configureSessionSecurity();
  registerAppProtocol();
  registerIpc();
  createWindow();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      log.error('startup failed:', e);
      dialog.showErrorBox('InterviewAI failed to start', e instanceof Error ? e.message : String(e));
      app.quit();
    });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && boot) createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    saveState();
    void backend?.close();
  });
}
