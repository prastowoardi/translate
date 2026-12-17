const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  clipboard,
  ipcMain,
  nativeImage,
  powerMonitor,
  screen,
  shell,
  systemPreferences,
} = require('electron');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { createStore } = require('./services/store');
const { normalizeShortcut } = require('./services/shortcuts');
const { syncGnomeCustomShortcut } = require('./services/linuxShortcut');
const { pasteOnLinux } = require('./services/linuxPaste');
const { EXTRA_LANGUAGE_CATALOG } = require('./services/languages');
const { translateText } = require('./services/translator');
const { parseWinProbeOutput, createWinFocusTracker } = require('./services/winFocusGuard');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const isLinux = process.platform === 'linux';

const RELAUNCH_OPEN_FLAG = '--relaunch-open';
const LINUX_TRIGGER_FLAG = '--trigger-translate';
const REOPEN_MARKER_FILE = '.reopen-popup';
const MAC_LAUNCHD_LABEL = 'com.translate.app';

function resolveScriptPath(...segments) {
  const base = path.join(__dirname, '..', ...segments);
  return app.isPackaged ? base.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1') : base;
}

const LINUX_TRIGGER_SCRIPT = resolveScriptPath('scripts', 'trigger-linux.sh');
const LINUX_PASTE_SCRIPT = resolveScriptPath('scripts', 'linux_paste.py');

const DEFAULT_SETTINGS_FALLBACK = {
  openOnTrayHover: true,
};

let store;
let mainWindow = null;
let tray = null;
let isPinned = false;
let lastBlurHideAt = 0;
let lastPopupOpenAt = 0;
let focusGuardTimer = null;
let isProbingWinFocus = false;
const winFocusTracker = createWinFocusTracker();
let clipboardWatcher = null;
let lastObservedClipboard = '';
let isCapturingSelection = false;
let lastExternalPid = 0;
let lastExternalHwnd = 0;
let isOpeningPopup = false;
let isRestarting = false;
let popupSawFocus = false;
let linuxTriggerServer = null;
let activeTranslateController = null;

// Prevent multiple instances
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine = []) => {
    const isTrigger = Array.isArray(commandLine) && commandLine.includes(LINUX_TRIGGER_FLAG);
    openPopup({ mode: 'read', captureSelection: isTrigger, autoTranslate: isTrigger });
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

function clampBoundsToWorkArea(bounds) {
  const display = screen.getDisplayMatching(bounds);
  const work = display.workArea;
  const maxW = Math.min(540, Math.max(340, work.width - 16));
  const maxH = Math.min(620, Math.max(200, work.height - 16));
  const width = Math.max(340, Math.min(maxW, Math.round(bounds.width)));
  const height = Math.max(200, Math.min(maxH, Math.round(bounds.height)));
  const x = Math.max(work.x + 8, Math.min(Math.round(bounds.x), work.x + work.width - width - 8));
  const y = Math.max(work.y + 8, Math.min(Math.round(bounds.y), work.y + work.height - height - 8));
  return { x, y, width, height };
}

function positionWindowNearTrayOrCursor(win, useTrayBounds = false) {
  const { width, height } = win.getBounds();
  const trayBounds = useTrayBounds && tray ? tray.getBounds() : null;
  const hasTrayBounds = Boolean(trayBounds && trayBounds.width > 0 && trayBounds.height > 0);

  const cursorOrTrayPoint = hasTrayBounds
    ? {
        x: Math.round(trayBounds.x + trayBounds.width / 2),
        y: Math.round(trayBounds.y + trayBounds.height / 2),
      }
    : screen.getCursorScreenPoint();

  const display = screen.getDisplayNearestPoint(cursorOrTrayPoint);
  const work = display.workArea;

  const x = Math.round(cursorOrTrayPoint.x - width / 2);
  let y;

  if (hasTrayBounds) {
    const isNearTop = trayBounds.y < display.bounds.y + display.bounds.height / 2;
    y = isNearTop ? trayBounds.y + trayBounds.height + 6 : trayBounds.y - height - 6;
  } else {
    y = Math.round(cursorOrTrayPoint.y + 16);
    if (y + height > work.y + work.height) {
      y = Math.round(cursorOrTrayPoint.y - height - 16);
    }
  }

  const clamped = clampBoundsToWorkArea({ x, y, width, height });
  win.setPosition(clamped.x, clamped.y, false);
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

  if (isMac) {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    mainWindow.setAlwaysOnTop(true, 'pop-up-menu');
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.webContents.on('preload-error', (_event, preloadPath, err) => {
    console.error('Preload error:', preloadPath, err);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('Renderer gone:', details);
  });

  mainWindow.on('show', () => {
    winFocusTracker.reset();
    startFocusGuard();
  });
  mainWindow.on('focus', () => {
    popupSawFocus = true;
  });
  mainWindow.on('hide', stopFocusGuard);

  mainWindow.on('blur', () => {
    if (Date.now() - lastPopupOpenAt < 500) return;
    setTimeout(hideOnOutsideFocusLoss, 50);
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function getMainWindowHwnd() {
  if (!isWin || !mainWindow || mainWindow.isDestroyed()) return 0;
  try {
    const buf = mainWindow.getNativeWindowHandle();
    if (buf.length >= 8) return Number(buf.readBigInt64LE(0));
    if (buf.length >= 4) return buf.readInt32LE(0);
  } catch {
    // Ignore native handle read errors
  }
  return 0;
}

function hideMainWindowFromFocusLoss() {
  if (!isPinned && mainWindow && mainWindow.isVisible()) {
    lastBlurHideAt = Date.now();
    mainWindow.hide();
  }
}

function hideOnOutsideFocusLoss() {
  if (Date.now() - lastPopupOpenAt < 500) return;
  if (isWin && (winHelperDaemon.isRunning() || !popupSawFocus)) return;
  if (isLinux && !popupSawFocus) return;
  if (mainWindow && mainWindow.webContents && mainWindow.webContents.isDevToolsFocused()) return;
  if (!isPinned && mainWindow && mainWindow.isVisible() && !mainWindow.isFocused()) {
    hideMainWindowFromFocusLoss();
  }
}

function stopFocusGuard() {
  if (focusGuardTimer) {
    clearInterval(focusGuardTimer);
    focusGuardTimer = null;
  }
  isProbingWinFocus = false;
}

async function pollWindowsFocusAndOutsideClick() {
  if (!isWin || isProbingWinFocus || !mainWindow || !mainWindow.isVisible() || isPinned) return;
  if (mainWindow.webContents && mainWindow.webContents.isDevToolsFocused()) return;
  if (!winHelperDaemon.isRunning()) {
    winHelperDaemon.start();
    return;
  }

  const winHwnd = getMainWindowHwnd();
  if (!winHwnd) return;

  const openedAt = lastPopupOpenAt;
  isProbingWinFocus = true;
  try {
    const raw = await winHelperDaemon.request('probe', String(winHwnd), 1000);
    if (!raw || openedAt !== lastPopupOpenAt || !mainWindow || !mainWindow.isVisible() || isPinned) {
      return;
    }

    const probe = parseWinProbeOutput(raw);
    const verdict = winFocusTracker.evaluate({
      probe,
      winHwnd,
      ownPid: process.pid,
      elapsedMs: Date.now() - openedAt,
    });
    if (verdict.shouldHide) {
      hideMainWindowFromFocusLoss();
    }
  } finally {
    isProbingWinFocus = false;
  }
}

function startFocusGuard() {
  stopFocusGuard();
  const intervalMs = isWin ? 60 : 120;
  focusGuardTimer = setInterval(() => {
    if (!mainWindow || !mainWindow.isVisible()) {
      stopFocusGuard();
      return;
    }
    hideOnOutsideFocusLoss();
    if (isWin && mainWindow && mainWindow.isVisible() && !isPinned) {
      pollWindowsFocusAndOutsideClick();
    }
  }, intervalMs);
}

function createJsonLineDaemon({ name, enabled, getSpawnSpec }) {
  let proc = null;
  let ready = false;
  let seq = 0;
  let stdoutBuf = '';
  const pending = new Map();

  function reset(reason = '') {
    ready = false;
    stdoutBuf = '';
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    pending.clear();
    if (proc) {
      try {
        proc.kill();
      } catch {
        // Ignore kill errors
      }
      proc = null;
    }
    if (reason) {
      console.warn(`[${name}] reset: ${reason}`);
    }
  }

  function start() {
    if (!enabled || proc || app.isQuitting) return;
    const spec = getSpawnSpec();
    if (!spec) return;
    try {
      const child = spawn(spec.command, spec.args, {
        stdio: ['pipe', 'pipe', 'ignore'],
        ...spec.options,
      });
      proc = child;
      ready = false;
      stdoutBuf = '';

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk;
        let nlIdx;
        while ((nlIdx = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, nlIdx).trim();
          stdoutBuf = stdoutBuf.slice(nlIdx + 1);
          if (!line) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.ready) {
            ready = true;
            continue;
          }
          if (msg.id !== undefined && pending.has(msg.id)) {
            const entry = pending.get(msg.id);
            pending.delete(msg.id);
            clearTimeout(entry.timer);
            entry.resolve(typeof msg.out === 'string' ? msg.out : '');
          }
        }
      });

      child.on('error', () => {
        if (proc === child) reset();
      });
      child.on('exit', () => {
        if (proc === child) reset();
      });
    } catch {
      proc = null;
    }
  }

  function request(cmd, arg = '', timeoutMs = 2500) {
    if (!proc || !ready || !proc.stdin.writable) {
      return Promise.resolve(null);
    }
    const id = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reset(`timeout on ${cmd}`);
          resolve(null);
        }
      }, timeoutMs);

      pending.set(id, { resolve, timer });
      try {
        proc.stdin.write(`${JSON.stringify({ id, cmd, arg })}\n`);
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        reset(`write failed on ${cmd}`);
        resolve(null);
      }
    });
  }

  function isRunning() {
    return Boolean(proc);
  }

  return {
    start,
    reset,
    request,
    isRunning,
  };
}

const MAC_SELECTION_SCRIPT = resolveScriptPath('scripts', 'mac_selection.py');
const MAC_PYTHON_BIN = isMac && fs.existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3';
const WIN_HELPER_SCRIPT = resolveScriptPath('scripts', 'win_helper.ps1');

const macHelperDaemon = createJsonLineDaemon({
  name: 'mac-helper',
  enabled: isMac,
  getSpawnSpec: () => ({
    command: MAC_PYTHON_BIN,
    args: [MAC_SELECTION_SCRIPT, '--daemon'],
  }),
});

const winHelperDaemon = createJsonLineDaemon({
  name: 'win-helper',
  enabled: isWin,
  getSpawnSpec: () => {
    try {
      const script = fs.readFileSync(WIN_HELPER_SCRIPT, 'utf8');
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      return {
        command: 'powershell',
        args: ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        options: { windowsHide: true },
      };
    } catch {
      return null;
    }
  },
});

async function runMacHelper(cmd, arg = '', timeoutMs = 2500) {
  const daemonOut = await macHelperDaemon.request(cmd, arg, timeoutMs);
  if (daemonOut !== null) return daemonOut;

  // Ensure daemon is warming up for future calls
  macHelperDaemon.start();

  const args = arg !== '' ? [cmd, String(arg)] : [cmd];
  return new Promise((resolve) => {
    execFile(MAC_PYTHON_BIN, [MAC_SELECTION_SCRIPT, ...args], { timeout: timeoutMs }, (err, stdout) => {
      if (err) {
        resolve('');
        return;
      }
      resolve(stdout || '');
    });
  });
}

function focusWindowsPopup() {
  if (!isWin) return;
  const winHwnd = getMainWindowHwnd();
  if (!winHwnd) return;
  winHelperDaemon.start();
  winHelperDaemon.request('focus', String(winHwnd), 400).then((res) => {
    if (res === '1') {
      winFocusTracker.evaluate({
        probe: { fgHwnd: winHwnd, fgPid: process.pid, isDown: false, tapped: false, outside: false, pointPid: process.pid },
        winHwnd,
        ownPid: process.pid,
        elapsedMs: 0,
      });
    }
  });
}

async function runWinSendKeys(keys) {
  const daemonOut = await winHelperDaemon.request('sendkeys', keys, 4000);
  if (daemonOut !== null) return daemonOut === '1';

  winHelperDaemon.start();
  const psScript = [
    'try {',
    "  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class WinKeys { [DllImport(\"user32.dll\")] public static extern short GetAsyncKeyState(int vKey); }'",
    '  $deadline = [DateTime]::UtcNow.AddMilliseconds(1200)',
    '  while ([DateTime]::UtcNow -lt $deadline) {',
    '    $held = (([WinKeys]::GetAsyncKeyState(0x0D) -band 0x8000) -ne 0) -or (([WinKeys]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0) -or (([WinKeys]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0) -or (([WinKeys]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0) -or (([WinKeys]::GetAsyncKeyState(0x5B) -band 0x8000) -ne 0) -or (([WinKeys]::GetAsyncKeyState(0x5C) -band 0x8000) -ne 0)',
    '    if (-not $held) { break }',
    '    Start-Sleep -Milliseconds 15',
    '  }',
    '} catch {}',
    `(New-Object -ComObject WScript.Shell).SendKeys('${keys}')`,
  ].join('; ');

  return new Promise((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript],
      { timeout: 8000, windowsHide: true },
      (err) => resolve(!err)
    );
  });
}

function tryPasteToActiveApp(modInfo = null) {
  return new Promise((resolve) => {
    if (isMac) {
      setTimeout(() => {
        const pidArg = lastExternalPid > 0 ? String(lastExternalPid) : '0';
        runMacHelper('paste', pidArg).then(() => resolve({ pasted: true, warning: '' }));
      }, 60);
    } else if (isWin) {
      setTimeout(async () => {
        const pasteArg = `${lastExternalHwnd || 0},${process.pid}`;
        const daemonOut = await winHelperDaemon.request('paste', pasteArg, 4000);
        if (daemonOut !== null) {
          resolve({ pasted: daemonOut === '1', warning: '' });
          return;
        }
        const ok = await runWinSendKeys('^v');
        resolve({ pasted: Boolean(ok), warning: '' });
      }, 80);
    } else if (isLinux) {
      const tokenFilePath = path.join(app.getPath('userData'), 'linux-remote-desktop-token.json');
      pasteOnLinux({
        tokenFilePath,
        pythonScriptPath: LINUX_PASTE_SCRIPT,
      })
        .then((res) => {
          const modPart =
            modInfo && typeof modInfo === 'object'
              ? ` modReason=${modInfo.reason || 'unknown'} modWaitMs=${Number(modInfo.waitedMs) || 0}`
              : '';
          console.log(`[paste] linux method=${res.method} pasted=${res.pasted}${modPart}`);
          resolve({ pasted: Boolean(res.pasted), warning: res.warning || '' });
        })
        .catch(() => resolve({ pasted: false, warning: '' }));
    } else {
      resolve({ pasted: false, warning: '' });
    }
  });
}

function triggerCopyShortcut(forceKey = false) {
  if (isMac) {
    return runMacHelper(forceKey ? 'copy-key' : 'copy').then((method) => (method || 'key').trim());
  }
  if (isWin) {
    return runWinSendKeys('^c').then(() => 'win-sendkeys');
  }
  return Promise.resolve('none');
}

function waitForClipboardChange(baseline, timeoutMs = 350, intervalMs = 10) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const check = () => {
      const current = clipboard.readText();
      if (current && current !== baseline) {
        resolve(current);
        return;
      }
      if (Date.now() >= deadline) {
        resolve('');
        return;
      }
      setTimeout(check, intervalMs);
    };
    check();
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
    if (isCapturingSelection) return;
    const current = clipboard.readText() || '';
    if (current === lastObservedClipboard) return;
    lastObservedClipboard = current;

    const trimmed = current.trim();
    if (!trimmed || trimmed.length > 4000) return;
    // Ignore when popup itself is focused (user copying inside translator)
    if (mainWindow && mainWindow.isFocused()) return;

    openPopup({ mode: 'read', captureSelection: false, autoTranslate: true, fromTray: false });
  }, 400);
}

async function copySelectionWithFallback(baseline, hasNonText) {
  let copyMethod = await triggerCopyShortcut();
  let after = await waitForClipboardChange(baseline, 350, 10);
  if (!after && isMac && copyMethod === 'menu') {
    copyMethod = `menu->${await triggerCopyShortcut(true)}`;
    after = await waitForClipboardChange(baseline, 300, 10);
  }
  console.log(`[capture] axLen=0 hasNonText=${hasNonText} copyMethod=${copyMethod} afterLen=${after ? after.length : 0}`);
  return after;
}

async function captureSelectedText({ preCapturedAx = null } = {}) {
  if (isMac) {
    const trusted = systemPreferences.isTrustedAccessibilityClient(false);
    if (!trusted) {
      // Trigger macOS Accessibility prompt so user can allow Electron once
      systemPreferences.isTrustedAccessibilityClient(true);
      return {
        text: '',
        warning: 'Aktifkan izin Accessibility untuk Electron di System Settings → Privacy & Security → Accessibility agar teks diblok otomatis terbaca.',
      };
    }

    const axText = (preCapturedAx !== null ? preCapturedAx : await runMacHelper('ax')).trim();
    if (axText) {
      console.log(`[capture] axLen=${axText.length}`);
      return { text: axText, warning: '' };
    }
  }

  if (isLinux) {
    const primarySelection = (clipboard.readText('selection') || '').trim();
    console.log(`[capture] linuxPrimaryLen=${primarySelection.length}`);
    return { text: primarySelection, warning: '' };
  }

  const formats = clipboard.availableFormats();
  const hasNonText = formats.some((f) => !f.startsWith('text/'));
  const prevText = clipboard.readText();

  isCapturingSelection = true;
  try {
    if (hasNonText) {
      const after = await copySelectionWithFallback(prevText, true);
      if (after) {
        lastObservedClipboard = clipboard.readText() || after;
      }
      return { text: after, warning: '' };
    }

    const sentinel = `__moon_sel_${Date.now()}__`;
    clipboard.writeText(sentinel);
    lastObservedClipboard = clipboard.readText() || '';

    const after = await copySelectionWithFallback(sentinel, false);

    if (after) {
      lastObservedClipboard = clipboard.readText() || after;
      return { text: after, warning: '' };
    }

    // Nothing was selected: restore previous clipboard
    clipboard.writeText(prevText || '');
    lastObservedClipboard = clipboard.readText() || '';
    return { text: '', warning: '' };
  } finally {
    isCapturingSelection = false;
  }
}

async function openPopup({ mode = 'read', captureSelection = false, autoTranslate = false, fromTray = false } = {}) {
  if (!mainWindow || isOpeningPopup) return;
  isOpeningPopup = true;

  try {
    const settings = store.getSettings();
    const shouldCaptureMacAx =
      isMac && mode === 'read' && captureSelection && settings.autoCopySelection && systemPreferences.isTrustedAccessibilityClient(false);
    let preCapturedAx = null;

    if (isMac && (!mainWindow.isVisible() || !mainWindow.isFocused() || shouldCaptureMacAx)) {
      try {
        if (shouldCaptureMacAx) {
          const prepRaw = await runMacHelper('prep', '', 1000);
          const nlIdx = prepRaw.indexOf('\n');
          const pidLine = nlIdx === -1 ? prepRaw : prepRaw.slice(0, nlIdx);
          const frontPid = parseInt(pidLine.trim(), 10);
          if (frontPid > 0 && frontPid !== process.pid) {
            lastExternalPid = frontPid;
          }
          preCapturedAx = nlIdx === -1 ? '' : prepRaw.slice(nlIdx + 1);
        } else {
          const frontPid = parseInt((await runMacHelper('frontmost', '', 1000)).trim(), 10);
          if (frontPid > 0 && frontPid !== process.pid) {
            lastExternalPid = frontPid;
          }
        }
      } catch {
        // Ignore frontmost detection failure
      }
    }

    if (isWin && (!mainWindow.isVisible() || !mainWindow.isFocused())) {
      winHelperDaemon.start();
      try {
        const fgRaw = await winHelperDaemon.request('fg', '', 250);
        const fgNum = Number(fgRaw);
        if (fgNum && fgNum !== getMainWindowHwnd()) {
          lastExternalHwnd = fgNum;
        }
      } catch {
        // Ignore foreground lookup failure
      }
    }

    let initialText = '';
    let warning = '';

    if (mode === 'read') {
      try {
        if (captureSelection && settings.autoCopySelection) {
          const captured = await captureSelectedText({ preCapturedAx });
          initialText = captured.text;
          warning = captured.warning;
        }
      } catch {
        // Fall back to clipboard or empty input
      }
      if (!initialText && settings.autoReadClipboard) {
        initialText = clipboard.readText() || '';
      }
    }

    lastPopupOpenAt = Date.now();
    popupSawFocus = false;
    winFocusTracker.reset();
    positionWindowNearTrayOrCursor(mainWindow, fromTray);
    if (isMac) {
      app.focus({ steal: true });
    }
    mainWindow.show();
    if (isWin) {
      mainWindow.moveTop();
      focusWindowsPopup();
    } else if (isLinux) {
      mainWindow.moveTop();
    }
    mainWindow.focus();
    startFocusGuard();
    setTimeout(() => {
      if (mainWindow && mainWindow.isVisible() && Date.now() - lastPopupOpenAt < 400) {
        if (isMac && !mainWindow.isFocused()) {
          app.focus({ steal: true });
          mainWindow.focus();
        } else if (isWin) {
          if (!winFocusTracker.hasSawOsFocus()) {
            focusWindowsPopup();
          }
          if (!mainWindow.isFocused()) {
            mainWindow.focus();
          }
        }
      }
    }, 120);
    if (isWin) {
      setTimeout(() => {
        if (mainWindow && mainWindow.isVisible() && Date.now() - lastPopupOpenAt < 500 && !winFocusTracker.hasSawOsFocus()) {
          focusWindowsPopup();
          if (!mainWindow.isFocused()) {
            mainWindow.focus();
          }
        }
      }, 280);
    }

    mainWindow.webContents.send('popup:opened', {
      mode,
      text: initialText.trim(),
      autoTranslate: autoTranslate && Boolean(initialText.trim()),
      warning,
    });
  } finally {
    isOpeningPopup = false;
  }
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
      click: async () => {
        await openPopup({ mode: 'read', autoTranslate: false });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('popup:open-settings');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Restart Translate',
      click: () => restartApp({ reopenPopup: false }),
    },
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

function getLinuxTriggerSocketPath() {
  return path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'com.translate.app.sock');
}

function startLinuxTriggerServer() {
  if (!isLinux || linuxTriggerServer) return;
  const sockPath = getLinuxTriggerSocketPath();
  try {
    if (fs.existsSync(sockPath)) {
      fs.unlinkSync(sockPath);
    }
  } catch {
    // Ignore stale socket unlink error
  }

  const server = net.createServer((conn) => {
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('data', (chunk) => {
      buf += chunk;
      if (buf.includes('\n')) {
        const cmd = buf.trim();
        buf = '';
        if (cmd === 'open') {
          openPopup({ mode: 'read', captureSelection: false, autoTranslate: false });
        } else {
          openPopup({ mode: 'read', captureSelection: true, autoTranslate: true });
        }
        conn.end('ok\n');
      }
    });
  });

  server.on('error', (err) => {
    console.warn('[linux-trigger] socket error:', err.message);
  });

  server.listen(sockPath, () => {
    try {
      fs.chmodSync(sockPath, 0o600);
    } catch {
      // Ignore chmod error
    }
  });
  linuxTriggerServer = server;
}

function stopLinuxTriggerServer() {
  if (linuxTriggerServer) {
    try {
      linuxTriggerServer.close();
    } catch {
      // Ignore close error
    }
    linuxTriggerServer = null;
  }
  if (isLinux) {
    try {
      const sockPath = getLinuxTriggerSocketPath();
      if (fs.existsSync(sockPath)) {
        fs.unlinkSync(sockPath);
      }
    } catch {
      // Ignore socket unlink error
    }
  }
}

function cleanupAppResources() {
  if (activeTranslateController) {
    activeTranslateController.abort();
    activeTranslateController = null;
  }
  macHelperDaemon.reset();
  winHelperDaemon.reset();
  stopLinuxTriggerServer();
  stopFocusGuard();
  if (clipboardWatcher) {
    clearInterval(clipboardWatcher);
    clipboardWatcher = null;
  }
  globalShortcut.unregisterAll();
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
  }
}

function consumeReopenMarker() {
  try {
    const markerPath = path.join(app.getPath('userData'), REOPEN_MARKER_FILE);
    if (fs.existsSync(markerPath)) {
      fs.unlinkSync(markerPath);
      return true;
    }
  } catch {
    // Ignore marker read/unlink errors
  }
  return false;
}

function writeReopenMarker() {
  try {
    fs.writeFileSync(path.join(app.getPath('userData'), REOPEN_MARKER_FILE), '1', 'utf8');
  } catch {
    // Ignore marker write error
  }
}

function relaunchOnLinux(args) {
  // Wait for the current process to exit so SingletonLock is released before the new instance checks it.
  const waitScript = 'i=0; while kill -0 "$1" 2>/dev/null && [ "$i" -lt 60 ]; do sleep 0.05; i=$((i+1)); done; shift; exec "$@"';
  const scriptArgs = ['-c', waitScript, '_', String(process.pid), process.execPath, ...args];

  // Use systemd-run so the relaunched process escapes systemd KillMode=control-group
  // used by GNOME .desktop launchers and systemd user units.
  const unitArgs = [
    '--user',
    '--collect',
    '--quiet',
    `--property=WorkingDirectory=${process.cwd()}`,
    '--property=KillMode=process',
    '--',
    '/bin/sh',
    ...scriptArgs,
  ];

  execFile('systemd-run', unitArgs, { timeout: 2500 }, (err) => {
    if (err) {
      try {
        const child = spawn('/bin/sh', scriptArgs, {
          cwd: process.cwd(),
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      } catch {
        app.relaunch({ args });
      }
    }
    app.quit();
  });
}

function restartApp({ reopenPopup = false } = {}) {
  if (isRestarting) return false;
  isRestarting = true;

  const isMacLaunchAgent = isMac && process.env.XPC_SERVICE_NAME === MAC_LAUNCHD_LABEL;
  if (isMacLaunchAgent) {
    if (reopenPopup) {
      writeReopenMarker();
    }
    app.isQuitting = true;
    app.releaseSingleInstanceLock();
    cleanupAppResources();
    const uid = typeof process.getuid === 'function' ? process.getuid() : '';
    const target = `gui/${uid}/${MAC_LAUNCHD_LABEL}`;
    execFile('launchctl', ['kickstart', '-k', target], { timeout: 3000 }, (err) => {
      if (err) {
        // Fallback: non-zero exit triggers launchd KeepAlive SuccessfulExit=false restart
        app.exit(1);
      }
    });
    return true;
  }

  const baseArgs = process.argv.slice(1).filter((arg) => arg !== RELAUNCH_OPEN_FLAG);
  const args = reopenPopup ? [...baseArgs, RELAUNCH_OPEN_FLAG] : baseArgs;

  if (isLinux) {
    if (reopenPopup) {
      writeReopenMarker();
    }
    app.isQuitting = true;
    app.releaseSingleInstanceLock();
    cleanupAppResources();
    relaunchOnLinux(args);
    return true;
  }

  app.isQuitting = true;
  app.releaseSingleInstanceLock();
  app.relaunch({ args });
  app.quit();
  return true;
}

function applyLoginItemSetting(enabled) {
  try {
    const appPath = app.getAppPath();
    const isPackaged = app.isPackaged;
    const devArg = isWin ? `"${appPath}"` : appPath;
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: true,
      path: process.execPath,
      args: isPackaged ? [] : [devArg],
    });
  } catch {
    // Ignore on platforms/environments where login item registration is unsupported
  }
}

function registerShortcuts(settings) {
  globalShortcut.unregisterAll();
  const errors = [];

  if (settings.shortcutTranslate) {
    const accel = normalizeShortcut(settings.shortcutTranslate, process.platform) || settings.shortcutTranslate;
    if (isLinux) {
      const gnomeResult = syncGnomeCustomShortcut({
        shortcutStr: accel,
        triggerScriptPath: LINUX_TRIGGER_SCRIPT,
      });
      if (gnomeResult.synced) {
        console.log(`[shortcut] synced GNOME custom keybinding=${gnomeResult.binding}`);
        return errors;
      }
      console.warn(`[shortcut] GNOME sync skipped (${gnomeResult.error}), falling back to globalShortcut`);
    }
    const ok = globalShortcut.register(accel, () => {
      console.log(`[shortcut] triggered accel=${accel} isOpeningPopup=${isOpeningPopup}`);
      openPopup({ mode: 'read', captureSelection: true, autoTranslate: true });
    });
    console.log(`[shortcut] registered accel=${accel} ok=${ok}`);
    if (!ok) errors.push(`Gagal mendaftarkan shortcut (${accel}).`);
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

  ipcMain.handle('app:cancel-translate', () => {
    if (activeTranslateController) {
      activeTranslateController.abort();
      activeTranslateController = null;
    }
    return true;
  });

  ipcMain.handle('app:translate', async (event, payload) => {
    if (activeTranslateController) {
      activeTranslateController.abort();
    }
    const controller = new AbortController();
    activeTranslateController = controller;

    try {
      const settings = store.getSettings();
      const requestId = payload.requestId;
      const result = await translateText({
        text: payload.text,
        sourceLang: payload.sourceLang,
        targetLang: payload.targetLang,
        mode: payload.mode,
        tone: payload.tone,
        explain: Boolean(payload.explain),
        matchInputCasing: settings.matchInputCasing !== false,
        languages: settings.languages,
        geminiApiKey: settings.geminiApiKey,
        geminiModel: settings.geminiModel,
        signal: controller.signal,
        onChunk:
          requestId !== undefined
            ? (chunkText) => {
                if (!controller.signal.aborted && !event.sender.isDestroyed()) {
                  event.sender.send('translate:chunk', { requestId, text: chunkText });
                }
              }
            : undefined,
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
      if (err.name === 'AbortError' || controller.signal.aborted) {
        return { ok: false, aborted: true, error: '' };
      }
      return { ok: false, error: err.message || 'Terjemahan gagal.' };
    } finally {
      if (activeTranslateController === controller) {
        activeTranslateController = null;
      }
    }
  });

  ipcMain.handle('app:save-settings', (_event, partial) => {
    const prev = store.getSettings();
    const sanitized = { ...partial };
    if (typeof sanitized.shortcutTranslate === 'string' && sanitized.shortcutTranslate.trim()) {
      sanitized.shortcutTranslate =
        normalizeShortcut(sanitized.shortcutTranslate, process.platform) || sanitized.shortcutTranslate.trim();
    }
    if (typeof sanitized.shortcutPasteToChat === 'string' && sanitized.shortcutPasteToChat.trim()) {
      sanitized.shortcutPasteToChat =
        normalizeShortcut(sanitized.shortcutPasteToChat, process.platform) || sanitized.shortcutPasteToChat.trim();
    }
    const updated = store.saveSettings(sanitized);

    let shortcutWarnings = [];
    if (partial.shortcutTranslate !== undefined && partial.shortcutTranslate !== prev.shortcutTranslate) {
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
    clipboard.writeText(text || '');
    lastObservedClipboard = clipboard.readText() || '';
    if (hideAfter && !isPinned && mainWindow) {
      mainWindow.hide();
    }
    return true;
  });

  ipcMain.handle('app:paste-text', async (_event, { text, modInfo = null }) => {
    const value = text || '';
    if (!value) return { ok: false, pasted: false, warning: '' };

    clipboard.writeText(value);
    lastObservedClipboard = clipboard.readText() || '';

    if (isMac && !systemPreferences.isTrustedAccessibilityClient(false)) {
      systemPreferences.isTrustedAccessibilityClient(true);
      if (!isPinned && mainWindow) {
        mainWindow.hide();
      }
      return {
        ok: true,
        pasted: false,
        warning:
          'Teks sudah disalin! Aktifkan izin Accessibility di System Settings → Privacy & Security → Accessibility untuk tempel otomatis.',
      };
    }

    if (mainWindow) {
      if (!isPinned) {
        mainWindow.hide();
      } else {
        mainWindow.blur();
      }
    }

    const { pasted, warning } = await tryPasteToActiveApp(modInfo);
    if (!pasted && warning && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      lastPopupOpenAt = Date.now();
      popupSawFocus = false;
      mainWindow.show();
      mainWindow.focus();
    }
    return { ok: true, pasted, warning: warning || '' };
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
    const clamped = clampBoundsToWorkArea({
      x: bounds.x,
      y: bounds.y,
      width: width || bounds.width,
      height: height || bounds.height,
    });
    mainWindow.setBounds(clamped, isMac && mainWindow.isVisible());
  });

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (typeof url === 'string' && url.startsWith('https://')) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:restart', () => {
    return restartApp({ reopenPopup: true });
  });
}

app.whenReady().then(() => {
  if (!gotTheLock) return;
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
    if (Date.now() - lastBlurHideAt < 700) return;
    const s = store.getSettings();
    const hoverEnabled = s.openOnTrayHover !== undefined ? s.openOnTrayHover : DEFAULT_SETTINGS_FALLBACK.openOnTrayHover;
    if (!hoverEnabled) return;
    if (mainWindow && !mainWindow.isVisible()) {
      openPopup({ mode: 'read', autoTranslate: false, fromTray: true });
    }
  };

  if (isMac) {
    tray.on('mouse-enter', handleTrayHover);
  } else if (isWin) {
    tray.on('mouse-move', handleTrayHover);
  }

  tray.on('right-click', () => {
    tray.popUpContextMenu(buildTrayMenu());
  });

  // Set context menu on Linux/other fallback, while keeping click handler responsive on macOS/Windows
  if (!isMac && !isWin) {
    tray.setContextMenu(contextMenu);
  }

  const settings = store.getSettings();
  const shortcutErrors = registerShortcuts(settings);
  if (shortcutErrors.length > 0) {
    console.error('Shortcut registration warnings:', shortcutErrors);
  }
  syncClipboardWatcher();
  applyLoginItemSetting(settings.launchAtLogin);
  if (isMac) {
    console.log('macOS Accessibility trusted:', systemPreferences.isTrustedAccessibilityClient(false));
    macHelperDaemon.start();
  } else if (isWin) {
    winHelperDaemon.start();
  } else if (isLinux) {
    startLinuxTriggerServer();
  }

  powerMonitor.on('resume', () => {
    const resumeErrors = registerShortcuts(store.getSettings());
    if (resumeErrors.length > 0) {
      console.error('Shortcut re-registration warnings on resume:', resumeErrors);
    }
    if (isMac && !macHelperDaemon.isRunning()) {
      macHelperDaemon.start();
    } else if (isWin && !winHelperDaemon.isRunning()) {
      winHelperDaemon.start();
    }
  });

  const shouldTrigger = process.argv.includes(LINUX_TRIGGER_FLAG);
  const shouldReopen = process.argv.includes(RELAUNCH_OPEN_FLAG) || consumeReopenMarker();
  if ((shouldTrigger || shouldReopen) && mainWindow) {
    const showAfterRestart = () =>
      openPopup({
        mode: 'read',
        captureSelection: shouldTrigger,
        autoTranslate: shouldTrigger,
        fromTray: !shouldTrigger,
      });
    if (mainWindow.webContents.isLoading()) {
      mainWindow.webContents.once('did-finish-load', showAfterRestart);
    } else {
      showAfterRestart();
    }
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    app.isQuitting = true;
    app.quit();
  });
}

app.on('will-quit', () => {
  cleanupAppResources();
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});
