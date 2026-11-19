const { app, BrowserWindow, BrowserView, ipcMain, shell } = require('electron');
const path = require('path');

const SLOTS = [
  { id: 'muse3', label: 'Muse 3', url: process.env.MUSE3_URL || 'https://muse.ai' },
  { id: 'muse2', label: 'Muse 2', url: process.env.MUSE2_URL || 'https://muse.ai' },
  { id: 'muse1', label: 'Muse 1', url: process.env.MUSE1_URL || 'https://muse.ai' },
];
let mainWindow;
let views = [];
let currentIndex = 0;

function iconForPlatform() {
  if (process.platform === 'win32') return path.join(__dirname, 'assets', 'icon.ico');
  if (process.platform === 'darwin') return path.join(__dirname, 'assets', 'icon.icns');
  return path.join(__dirname, 'assets', 'icon.png');
}

const AUTH_HOSTS = [
  'accounts.google.com',
  'google.com',
  'googleusercontent.com',
  'login.microsoftonline.com',
  'microsoftonline.com',
  'login.live.com',
  'outlook.live.com',
  'office.com',
  'facebook.com',
  'dropbox.com',
  'github.com',
];

function isAuthPopupUrl(url) {
  try {
    const target = new URL(url);
    const host = target.hostname.toLowerCase();
    const pathAndQuery = (target.pathname + target.search).toLowerCase();
    if (host === 'muse.ai' || host.endsWith('.muse.ai')) return true;
    if (AUTH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) return true;
    return /(oauth|openid|auth|login|signin|sign-in|connect|consent|authorize)/.test(pathAndQuery);
  } catch {
    return false;
  }
}

function openAuthPopup(url, partition, slotLabel) {
  const popup = new BrowserWindow({
    width: 640,
    height: 760,
    parent: mainWindow,
    modal: false,
    show: true,
    title: `Connect — ${slotLabel}`,
    autoHideMenuBar: true,
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  attachWindowOpenHandler(popup.webContents, partition, slotLabel);
  popup.loadURL(url);
  return popup;
}

function attachWindowOpenHandler(webContents, partition, slotLabel) {
  webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthPopupUrl(url)) {
      openAuthPopup(url, partition, slotLabel);
    } else {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

function layoutViews() {
  if (!mainWindow) return;
  const [width, height] = mainWindow.getContentSize();
  const barHeight = 40;
  const activeView = views[currentIndex];
  if (!activeView) return;

  // BrowserView has no setVisible() API. Removing inactive views from the
  // window leaves their WebContents, cookies, JS, and scroll state alive;
  // adding only the selected view makes the bottom renderer switcher
  // clickable and keeps the three persistent sessions isolated.
  for (const view of views) {
    if (view !== activeView) mainWindow.removeBrowserView(view);
  }
  if (!mainWindow.getBrowserViews().includes(activeView)) {
    mainWindow.addBrowserView(activeView);
  }
  activeView.setBounds({ x: 0, y: 0, width, height: Math.max(1, height - barHeight) });
}

function selectSlot(index) {
  if (!Number.isInteger(index) || index < 0 || index >= views.length) return;
  currentIndex = index;
  layoutViews();
  mainWindow.webContents.send('slot-selected', { index, ...SLOTS[index] });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 900, minWidth: 800, minHeight: 560,
    backgroundColor: '#FAF6F0',
    icon: iconForPlatform(),
    title: 'Desktop Buddy',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('resize', layoutViews);
  mainWindow.on('closed', () => { mainWindow = null; views = []; });

  views = SLOTS.map((slot) => {
    const view = new BrowserView({ webPreferences: { partition: `persist:${slot.id}`, contextIsolation: true, sandbox: true } });
    mainWindow.addBrowserView(view);
    attachWindowOpenHandler(view.webContents, `persist:${slot.id}`, slot.label);
    view.webContents.on('did-finish-load', () => mainWindow?.webContents.send('slot-load-state', { id: slot.id, loading: false }));
    view.webContents.on('did-start-loading', () => mainWindow?.webContents.send('slot-load-state', { id: slot.id, loading: true }));
    view.webContents.loadURL(slot.url);
    return view;
  });
  selectSlot(0);
}

ipcMain.handle('select-slot', (_event, index) => { selectSlot(index); return SLOTS[index] || null; });
ipcMain.handle('navigate-slot', (_event, direction) => {
  const view = views[currentIndex];
  if (!view) return false;
  if (direction === 'back' && view.webContents.canGoBack()) { view.webContents.goBack(); return true; }
  if (direction === 'forward' && view.webContents.canGoForward()) { view.webContents.goForward(); return true; }
  return false;
});
ipcMain.handle('reload-slot', () => { views[currentIndex]?.webContents.reload(); return true; });
ipcMain.handle('get-state', () => ({ currentIndex, slots: SLOTS }));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
