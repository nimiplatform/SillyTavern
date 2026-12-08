import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, protocol, session, webContents, utilityProcess } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import type { NimiElectronLocalAppTunnelProxy, RegisteredNimiElectronAppBridge } from '@nimiplatform/kit/shell/electron/main';
import fs from 'node:fs';
import { SILLYTAVERN_TUNNEL_ROUTES } from './tunnel-routes.mjs';
import { createSillyTavernTunnelCsrfForwarder } from './tunnel-csrf-forwarder.mjs';
import { sillyTavernDataRoot } from '../../scripts/nimi-data-root.mjs';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

type TunnelCsrfForwarder = Awaited<ReturnType<typeof createSillyTavernTunnelCsrfForwarder>>;

// Bind user data, session data and temp to the Host profile Nimi Desktop
// prepared under the selected data root, before any session or window and
// before the rest of Kit loads: a module that failed to load first would
// leave Electron on its default paths in the OS user's profile.
try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronStandardApplicationMenuTemplate,
  isAllowedElectronRendererUrl,
  registerNimiElectronAppAssetProtocolScheme,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const APP_ID = 'org.nimiplatform.sillytavern';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.org.nimiplatform.sillytavern';
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
// Native presentation is separate from metadata.icon artwork shown in Nimi Home.
const nativeAppIconPath = path.join(appRoot, 'assets', 'native', process.platform === 'win32' ? 'windows.ico' : process.platform === 'darwin' ? 'macos.png' : 'app.png');
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = 'http://127.0.0.1:1476/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];
let resettingRenderer = false;
let quitting = false;
let quitCleanupStarted = false;
let appBridge: RegisteredNimiElectronAppBridge | undefined;
let businessProcess: ReturnType<typeof utilityProcess.fork> | null = null;
let businessProcessExited = false;
let tunnelProxy: NimiElectronLocalAppTunnelProxy | undefined;
let tunnelForwarder: TunnelCsrfForwarder | undefined;
let tunnelGeneration = 0;
let retiringTunnel: Promise<void> = Promise.resolve();

app.setName('SillyTavern');
app.setAppUserModelId(NATIVE_BUNDLE_IDENTIFIER);
// macOS routes Cmd+C/V/X/A/Z and Cmd+Q through application menu roles.
Menu.setApplicationMenu(Menu.buildFromTemplate(
  createNimiElectronStandardApplicationMenuTemplate({ appName: 'SillyTavern' }),
));
registerNimiElectronAppAssetProtocolScheme(protocol);

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(nativeAppIconPath);

  const bridge = registerNimiElectronAppBridge({
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    onSessionReady: () => {
      const generation = ++tunnelGeneration;
      const previousTunnel = tunnelProxy;
      tunnelProxy = undefined;
      const previousForwarder = tunnelForwarder;
      tunnelForwarder = undefined;
      previousForwarder?.clearSession();
      retiringTunnel = retiringTunnel
        .then(async () => {
          await previousTunnel?.close().catch(() => undefined);
          await previousForwarder?.close().catch(() => undefined);
        })
        .then(async () => {
          if (generation !== tunnelGeneration || quitting || quitCleanupStarted) return;
          let forwarder: TunnelCsrfForwarder | undefined;
          try {
            forwarder = await createSillyTavernTunnelCsrfForwarder({
              targetOrigin: new URL(rendererUrl).origin,
              routes: SILLYTAVERN_TUNNEL_ROUTES,
            });
            if (generation !== tunnelGeneration || quitting || quitCleanupStarted) {
              await forwarder.close().catch(() => undefined);
              return;
            }
            const activeForwarder = forwarder;
            const proxy = await bridge.startLocalAppTunnel({
              baseUrl: activeForwarder.origin,
              routes: SILLYTAVERN_TUNNEL_ROUTES,
              locationPolicy: 'rewrite-loopback-only',
              onClosed: () => {
                activeForwarder.clearSession();
                if (tunnelProxy === proxy) tunnelProxy = undefined;
                if (tunnelForwarder === activeForwarder) {
                  tunnelForwarder = undefined;
                  void activeForwarder.close().catch(() => undefined);
                }
              },
            });
            if (generation !== tunnelGeneration || quitting || quitCleanupStarted) {
              await proxy.close().catch(() => undefined);
              await activeForwarder.close().catch(() => undefined);
              return;
            }
            tunnelForwarder = activeForwarder;
            tunnelProxy = proxy;
          } catch (error: unknown) {
            await forwarder?.close().catch(() => undefined);
            if (!quitting && !quitCleanupStarted && generation === tunnelGeneration) {
              process.stderr.write(`[sillytavern-tunnel] ${error instanceof Error ? error.message : String(error)}\n`);
            }
          }
        });
    },
    onSessionInvalidated: () => {
      tunnelGeneration += 1;
      const previousTunnel = tunnelProxy;
      tunnelProxy = undefined;
      const previousForwarder = tunnelForwarder;
      tunnelForwarder = undefined;
      previousForwarder?.clearSession();
      retiringTunnel = retiringTunnel.then(async () => {
        await previousTunnel?.close().catch(() => undefined);
        await previousForwarder?.close().catch(() => undefined);
      });
      resetAccountScopedRenderer();
    },
  });
  appBridge = bridge;

  if (!developmentRendererUrl) {
    await startBusinessServer();
  }
  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !resettingRenderer && BrowserWindow.getAllWindows().length === 0) app.quit();
});

app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  if (quitCleanupStarted) return;
  quitCleanupStarted = true;
  tunnelGeneration += 1;
  const activeBridge = appBridge;
  appBridge = undefined;
  const activeTunnel = tunnelProxy;
  tunnelProxy = undefined;
  const activeForwarder = tunnelForwarder;
  tunnelForwarder = undefined;
  activeForwarder?.clearSession();
  const activeBusinessProcess = businessProcess;
  businessProcess = null;

  void (async () => {
    try {
      activeBridge?.unregister();
    } catch {
      // Ignore bridge teardown errors during process shutdown.
    }
    await retiringTunnel.catch(() => undefined);
    await activeTunnel?.close().catch(() => undefined);
    await activeForwarder?.close().catch(() => undefined);
    await stopBusinessServer(activeBusinessProcess);
  })().finally(() => {
    quitting = true;
    app.quit();
  });
});

// A revoked/account-changed scope must not leave renderer timers or queued
// promises alive to use the rebound Host. This does not run on normal renewal.
function resetAccountScopedRenderer(): void {
  const windows = BrowserWindow.getAllWindows();
  if (quitting || quitCleanupStarted || windows.length === 0) return;
  resettingRenderer = true;
  try {
    for (const window of windows) window.destroy();
    void createMainWindow().catch((error: unknown) => {
      process.stderr.write(`[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}\n`);
    });
  } finally { resettingRenderer = false; }
}

async function createMainWindow(): Promise<void> {
  const window = new BrowserWindow({
    icon: nativeAppIconPath,
    width: 1180,
    height: 780,
    minWidth: 360,
    minHeight: 560,
    title: 'SillyTavern',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedElectronRendererUrl(url, allowedRendererUrls)) event.preventDefault();
  });
  try {
    await window.loadURL(rendererUrl);
  } catch (error) {
    if (!window.isDestroyed()) throw error;
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevelopmentRendererArgument = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevelopmentRendererArgument) {
    throw new Error('The production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) throw new Error('Nimi development renderer URL is missing.');
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) return '';
  if (values.length !== 1) throw new Error('Nimi development renderer URL must be singular.');
  const selected = values[0];
  if (!selected) throw new Error('Nimi development renderer URL is missing.');
  const raw = selected.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())
    || !parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}

async function stopBusinessServer(child: ReturnType<typeof utilityProcess.fork> | null): Promise<void> {
  if (!child || businessProcessExited) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      resolve();
    }, 1200);
    timer.unref?.();
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function startBusinessServer(): Promise<void> {
  // Fixed business process, with no Host launch/credential/Runtime environment.
  const env: Record<string, string> = {};
  // Electron utility-process networking needs SystemRoot on Windows.
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'PATH', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key]!;
  }
  env.ST_NIMI_PACKAGED = '1';
  const businessTemp = path.join(sillyTavernDataRoot(), 'tmp');
  fs.mkdirSync(businessTemp, { recursive: true });
  for (const key of ['TMPDIR', 'TEMP', 'TMP']) env[key] = businessTemp;
  businessProcessExited = false;
  businessProcess = utilityProcess.fork(path.join(appRoot, 'scripts', 'nimi-server.mjs'), [], {
    cwd: appRoot, env, stdio: 'pipe', serviceName: 'SillyTavern Data',
  });
  businessProcess.stdout?.on('data', (data) => process.stdout.write(data));
  businessProcess.stderr?.on('data', (data) => process.stderr.write(data));
  const child = businessProcess;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('SillyTavern data server startup timed out.')); }, 30000);
    child.once('exit', (code) => {
      businessProcessExited = true;
      clearTimeout(timer);
      reject(new Error(`SillyTavern data server exited (${code}).`));
      if (!quitting && !quitCleanupStarted) app.quit();
    });
    child.on('message', (message) => {
      if (message?.type !== 'sillytavern-ready') return;
      clearTimeout(timer);
      if (message.url !== productionRendererUrl) { child.kill(); reject(new Error('Unexpected SillyTavern server origin.')); }
      else resolve();
    });
  });
}
