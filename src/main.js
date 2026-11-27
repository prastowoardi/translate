const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  clipboard,
  ipcMain,
  nativeImage,
  screen,
  shell,
} = require('electron');
const path = require('path');
const { execFile } = require('child_process');
const { createStore } = require('./services/store');
const { EXTRA_LANGUAGE_CATALOG } = require('./services/languages');
const { translateText } = require('./services/translator');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

const DEFAULT_SETTINGS_FALLBACK = {
  openOnTrayHover: true,
};

let store;
let mainWindow = null;
let tray = null;
let isPinned = false;
let hoverHideTimer = null;
let lastBlurHideAt = 0;
let clipboardWatcher = null;
let lastObservedClipboard = '';
let ignoreNextClipboardChange = false;

// Prevent multiple instances
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    openPopup({ mode: 'read', autoTranslate: false });
  });
}

function createTrayIcon() {
  // Draw a crisp 24x24 RGBA bitmap icon (speech bubble + translate lines)
  const size = 24;
  const buf = Buffer.alloc(size * size * 4, 0);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const idx = (y * size + x) * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  };

  // Rounded square speech bubble
  for (let y = 3; y <= 18; y++) {
    for (let x = 3; x <= 20; x++) {
      const isCorner =
        (x === 3 || x === 20) && (y === 3 || y === 18);
      if (isCorner) continue;
      // Bubble border or fill
      const isBorder = x === 3 || x === 20 || y === 3 || y === 18;
      if (isBorder) {
        setPixel(x, y, 255, 255, 255, 255);
      } else {
        setPixel(x, y, 99, 102, 241, 255); // Indigo fill
      }
    }
  }
  // Speech tail
  setPixel(6, 19, 255, 255, 255, 255);
  setPixel(7, 19, 99, 102, 241, 255);
  setPixel(8, 19, 255, 255, 255, 255);
  setPixel(6, 20, 255, 255, 255, 255);
  setPixel(7, 20, 255, 255, 255, 255);

  // Inner "文 / A" stylized bars in white
  for (let x = 7; x <= 16; x++) setPixel(x, 8, 255, 255, 255, 255);
  setPixel(11, 6, 255, 255, 255, 255);
  setPixel(12, 6, 255, 255, 255, 255);
  setPixel(11, 7, 255, 255, 255, 255);
  setPixel(12, 7, 255, 255, 255, 255);
  for (let i = 0; i < 6; i++) {
    setPixel(9 + Math.floor(i * 0.9), 9 + i, 255, 255, 255, 255);
    setPixel(14 - Math.floor(i * 0.9), 9 + i, 255, 255, 255, 255);
  }

  const image = nativeImage.createFromBitmap(buf, { width: size, height: size });
  return image.resize({ width: 18, height: 18 });
}

function positionWindowNearTrayOrCursor(win, useTrayBounds = false) {
  const { width, height } = win.getBounds();
  const trayBounds = useTrayBounds && tray ? tray.getBounds() : null;
  const anchor =
    trayBounds && trayBounds.width > 0
      ? {
          x: Math.round(trayBounds.x + trayBounds.width / 2),
          y: isMac ? trayBounds.y + trayBounds.height + 6 : trayBounds.y - height - 6,
        }
      : screen.getCursorScreenPoint();

  const display = screen.getDisplayNearestPoint(anchor);
  const work = display.workArea;

  let x = Math.round(anchor.x - width / 2);
  let y = trayBounds && trayBounds.width > 0 ? anchor.y : Math.round(anchor.y + 16);

  if (y + height > work.y + work.height) {
    y = Math.round(anchor.y - height - 16);
  }

  x = Math.max(work.x + 8, Math.min(x, work.x + work.width - width - 8));
  y = Math.max(work.y + 8, Math.min(y, work.y + work.height - height - 8));

  win.setPosition(x, y, false);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 390,
    height: 240,
    minWidth: 340,
    minHeight: 200,
    frame: false,
    transparent: true,
    hasShadow: true,
    roundedCorners: true,
    show: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('blur', () => {
    setTimeout(() => {
      if (!isPinned && mainWindow && mainWindow.isVisible() && !mainWindow.isFocused()) {
        lastBlurHideAt = Date.now();
        mainWindow.hide();
      }
    }, 40);
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function tryCopySelection() {
  // Brief delay lets modifier keys (Alt/Option/Shift) release before simulating Cmd+C / Ctrl+C
  return new Promise((resolve) => {
    setTimeout(() => {
      if (isMac) {
        execFile(
          'osascript',
          ['-e', 'tell application "System Events" to keystroke "c" using command down'],
          { timeout: 1000 },
          () => setTimeout(resolve, 130)
        );
      } else if (isWin) {
        execFile(
          'powershell',
          ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("^c")'],
          { timeout: 1200 },
          () => setTimeout(resolve, 150)
        );
      } else {
        resolve();
      }
    }, 140);
  });
}

function syncClipboardWatcher() {
  const settings = store.getSettings();
  if (!settings.autoTranslateOnCopy) {
    if (clipboardWatcher) {
      clearInterval(clipboardWatcher);
      clipboardWatcher = null;
    }
    return;
  }

  lastObservedClipboard = clipboard.readText() || '';
  if (clipboardWatcher) return;

  clipboardWatcher = setInterval(() => {
    const current = clipboard.readText() || '';
    if (current === lastObservedClipboard) return;
    lastObservedClipboard = current;

    if (ignoreNextClipboardChange) {
      ignoreNextClipboardChange = false;
      return;
    }

    const trimmed = current.trim();
    if (!trimmed || trimmed.length > 4000) return;
    // Ignore when popup itself is focused (user copying inside translator)
    if (mainWindow && mainWindow.isFocused()) return;

    openPopup({ mode: 'read', captureSelection: false, autoTranslate: true, fromTray: false });
  }, 400);
}

async function captureSelectedText() {
  const formats = clipboard.availableFormats();
  const hasNonText = formats.some((f) => !f.startsWith('text/'));
  const prevText = clipboard.readText();

  if (hasNonText) {
    await tryCopySelection();
    const after = clipboard.readText();
    return after && after !== prevText ? after : '';
  }

  const sentinel = `__moon_sel_${Date.now()}__`;
  ignoreNextClipboardChange = true;
  lastObservedClipboard = sentinel;
  clipboard.writeText(sentinel);

  await tryCopySelection();
  const after = clipboard.readText();

  if (after && after !== sentinel) {
    lastObservedClipboard = after;
    return after;
  }

  // Nothing was selected or Accessibility permission blocked Cmd+C: restore previous clipboard
  ignoreNextClipboardChange = true;
  lastObservedClipboard = prevText || '';
  clipboard.writeText(prevText || '');
  return '';
}

async function openPopup({ mode = 'read', captureSelection = false, autoTranslate = false, fromTray = false } = {}) {
  if (!mainWindow) return;

  const settings = store.getSettings();
  let initialText = '';

  if (mode === 'read') {
    if (captureSelection && settings.autoCopySelection) {
      initialText = await captureSelectedText();
    }
    if (!initialText && settings.autoReadClipboard) {
      initialText = clipboard.readText() || '';
    }
  }

  positionWindowNearTrayOrCursor(mainWindow, fromTray);
  if (isMac) {
    app.focus({ steal: true });
  }
  mainWindow.show();
  mainWindow.focus();

  mainWindow.webContents.send('popup:opened', {
    mode,
    text: initialText.trim(),
    autoTranslate: autoTranslate && Boolean(initialText.trim()),
  });
}

function buildTrayMenu() {
  const settings = store.getSettings();

  const menu = Menu.buildFromTemplate([
    {
      label: 'Buka Translator',
      accelerator: settings.shortcutTranslate,
      click: () => openPopup({ mode: 'read', autoTranslate: false }),
    },
    { type: 'separator' },
    {
      label: 'Settings & Bahasa',
      click: () => {
        openPopup({ mode: 'read', autoTranslate: false });
        if (mainWindow) {
          mainWindow.webContents.send('popup:open-settings');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Keluar Translate',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  if (tray) {
    tray.setToolTip('Translate (Gemini AI)');
  }
  return menu;
}

function applyLoginItemSetting(enabled) {
  try {
    const appPath = app.getAppPath();
    const isPackaged = app.isPackaged;
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: true,
      path: process.execPath,
      args: isPackaged ? [] : [appPath],
    });
  } catch {
    // Ignore on platforms/environments where login item registration is unsupported
  }
}

function registerShortcuts(settings) {
  globalShortcut.unregisterAll();
  const errors = [];

  if (settings.shortcutTranslate) {
    const ok = globalShortcut.register(settings.shortcutTranslate, () => {
      openPopup({ mode: 'read', captureSelection: true, autoTranslate: true });
    });
    if (!ok) errors.push(`Gagal mendaftarkan shortcut (${settings.shortcutTranslate}).`);
  }

  return errors;
}

function setupIpc() {
  ipcMain.handle('app:get-state', () => {
    return {
      settings: store.getSettings(),
      history: store.getHistory(),
      catalog: EXTRA_LANGUAGE_CATALOG,
      platform: process.platform,
    };
  });

  ipcMain.handle('app:translate', async (_event, payload) => {
    try {
      const settings = store.getSettings();
      const result = await translateText({
        text: payload.text,
        sourceLang: payload.sourceLang,
        targetLang: payload.targetLang,
        mode: payload.mode,
        tone: payload.tone,
        explain: Boolean(payload.explain),
        languages: settings.languages,
        geminiApiKey: settings.geminiApiKey,
        geminiModel: settings.geminiModel,
      });

      const history =
        payload.saveHistory === false
          ? store.getHistory()
          : store.addHistoryItem({
              sourceText: payload.text.trim(),
              translatedText: result.translation,
              sourceLang: result.detectedLanguage || payload.sourceLang || 'auto',
              targetLang: payload.targetLang,
              engine: result.engine,
              mode: payload.mode,
              tone: payload.tone,
            });

      return { ok: true, result, history };
    } catch (err) {
      return { ok: false, error: err.message || 'Terjemahan gagal.' };
    }
  });

  ipcMain.handle('app:save-settings', (_event, partial) => {
    const prev = store.getSettings();
    const updated = store.saveSettings(partial);

    let shortcutWarnings = [];
    if (
      partial.shortcutTranslate !== undefined && partial.shortcutTranslate !== prev.shortcutTranslate ||
      partial.shortcutReply !== undefined && partial.shortcutReply !== prev.shortcutReply
    ) {
      shortcutWarnings = registerShortcuts(updated);
    }

    buildTrayMenu();
    syncClipboardWatcher();
    if (partial.launchAtLogin !== undefined) {
      applyLoginItemSetting(updated.launchAtLogin);
    }
    return { ok: true, settings: updated, shortcutWarnings };
  });

  ipcMain.handle('app:clear-history', () => {
    return store.clearHistory();
  });

  ipcMain.handle('app:record-history', (_event, item) => {
    if (!item || !item.sourceText || !item.translatedText) return store.getHistory();
    return store.addHistoryItem(item);
  });

  ipcMain.handle('app:copy-text', (_event, { text, hideAfter = false }) => {
    ignoreNextClipboardChange = true;
    lastObservedClipboard = text || '';
    clipboard.writeText(text || '');
    if (hideAfter && !isPinned && mainWindow) {
      mainWindow.hide();
    }
    return true;
  });

  ipcMain.handle('app:read-clipboard', () => {
    return clipboard.readText() || '';
  });

  ipcMain.handle('app:set-pinned', (_event, pinned) => {
    isPinned = Boolean(pinned);
    return isPinned;
  });

  ipcMain.handle('app:hide-window', () => {
    if (mainWindow) mainWindow.hide();
  });

  ipcMain.handle('app:resize-window', (_event, { width, height }) => {
    if (!mainWindow) return;
    const bounds = mainWindow.getBounds();
    const nextW = Math.max(340, Math.min(540, Math.round(width || bounds.width)));
    const nextH = Math.max(220, Math.min(620, Math.round(height || bounds.height)));
    mainWindow.setSize(nextW, nextH, true);
  });

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (typeof url === 'string' && url.startsWith('https://')) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });
}

app.whenReady().then(() => {
  if (isMac && app.dock) {
    app.dock.hide();
  }

  store = createStore(app.getPath('userData'));
  createMainWindow();
  setupIpc();

  tray = new Tray(createTrayIcon());
  const contextMenu = buildTrayMenu();

  tray.on('click', () => {
    if (Date.now() - lastBlurHideAt < 250) return;
    if (mainWindow && mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      openPopup({ mode: 'read', autoTranslate: false, fromTray: true });
    }
  });

  // Open on tray hover when enabled in settings
  const handleTrayHover = () => {
    if (Date.now() - lastBlurHideAt < 450) return;
    const s = store.getSettings();
    const hoverEnabled = s.openOnTrayHover !== undefined ? s.openOnTrayHover : DEFAULT_SETTINGS_FALLBACK.openOnTrayHover;
    if (!hoverEnabled) return;
    clearTimeout(hoverHideTimer);
    if (mainWindow && !mainWindow.isVisible()) {
      openPopup({ mode: 'read', autoTranslate: false, fromTray: true });
    }
  };

  tray.on('mouse-enter', handleTrayHover);

  tray.on('right-click', () => {
    tray.popUpContextMenu(buildTrayMenu());
  });

  // Set context menu on Linux/other fallback, while keeping click handler responsive on macOS/Windows
  if (!isMac && !isWin) {
    tray.setContextMenu(contextMenu);
  }

  const settings = store.getSettings();
  registerShortcuts(settings);
  syncClipboardWatcher();
  applyLoginItemSetting(settings.launchAtLogin);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    app.isQuitting = true;
    app.quit();
  });
}

app.on('will-quit', () => {
  if (clipboardWatcher) clearInterval(clipboardWatcher);
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});
