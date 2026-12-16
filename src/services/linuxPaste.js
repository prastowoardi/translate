const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const WAYLAND_PORTAL_DENIED_WARNING =
  'Teks sudah disalin! Aktifkan "Allow Remote Interaction" di dialog Remote Desktop agar tempel otomatis berfungsi di Wayland.';
const WAYLAND_UNAVAILABLE_WARNING =
  'Teks sudah disalin! Untuk tempel otomatis di Wayland, izinkan Remote Desktop portal atau pasang ydotool/wtype.';
const X11_UNAVAILABLE_WARNING =
  'Teks sudah disalin! Pasang xdotool (atau python3 + libXtst) untuk tempel otomatis di X11.';

function isWaylandSession(env = process.env) {
  return (env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland' || Boolean(env.WAYLAND_DISPLAY);
}

function isGnomeOrKdeDesktop(env = process.env) {
  const desktop = `${env.XDG_CURRENT_DESKTOP || ''} ${env.XDG_SESSION_DESKTOP || ''} ${env.DESKTOP_SESSION || ''}`.toLowerCase();
  return (
    desktop.includes('gnome') ||
    desktop.includes('ubuntu') ||
    desktop.includes('unity') ||
    desktop.includes('kde') ||
    desktop.includes('plasma')
  );
}

function findExecutable(name, env = process.env, existsSyncFn = fs.existsSync) {
  if (!name) return '';
  if (name.includes('/')) {
    return existsSyncFn(name) ? name : '';
  }
  const pathEnv = env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (existsSyncFn(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore stat errors on inaccessible PATH entries
    }
  }
  return '';
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runExecFile(execFileFn, cmd, args, options) {
  return new Promise((resolve) => {
    execFileFn(cmd, args, options, (err, stdout = '', stderr = '') => {
      resolve({
        ok: !err,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        err: err || null,
      });
    });
  });
}

function parseHelperJson(stdout) {
  if (!stdout || typeof stdout !== 'string') return null;
  const lines = stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Ignore non-JSON lines
    }
  }
  return null;
}

/**
 * Simulate Ctrl+V paste into the previously active Linux window.
 * Supports Wayland (ydotool / wtype / XDG RemoteDesktop portal) and X11 (XTest / xdotool).
 */
async function pasteOnLinux({
  env = process.env,
  tokenFilePath = '',
  pythonScriptPath = path.join(__dirname, '..', '..', 'scripts', 'linux_paste.py'),
  execFileFn = execFile,
  existsSyncFn = fs.existsSync,
  sleepFn = defaultSleep,
  delayMs = 240,
} = {}) {
  const pythonBin = findExecutable('python3', env, existsSyncFn);
  const hasHelperScript = Boolean(pythonBin && pythonScriptPath && existsSyncFn(pythonScriptPath));

  if (isWaylandSession(env)) {
    let waitedForFocus = false;
    const ensureFocusDelay = async () => {
      if (!waitedForFocus && delayMs > 0) {
        waitedForFocus = true;
        await sleepFn(delayMs);
      }
    };

    const ydotoolBin = findExecutable('ydotool', env, existsSyncFn);
    if (ydotoolBin) {
      await ensureFocusDelay();
      const res = await runExecFile(
        execFileFn,
        ydotoolBin,
        ['key', '29:1', '47:1', '47:0', '29:0'],
        { env, timeout: 2500 }
      );
      if (res.ok) {
        return { pasted: true, method: 'ydotool', warning: '' };
      }
    }

    if (!isGnomeOrKdeDesktop(env)) {
      const wtypeBin = findExecutable('wtype', env, existsSyncFn);
      if (wtypeBin) {
        await ensureFocusDelay();
        const res = await runExecFile(
          execFileFn,
          wtypeBin,
          ['-M', 'ctrl', '-P', 'v', '-p', 'v', '-m', 'ctrl'],
          { env, timeout: 2500 }
        );
        if (res.ok) {
          return { pasted: true, method: 'wtype', warning: '' };
        }
      }
    }

    if (hasHelperScript) {
      const remainingDelay = waitedForFocus ? 0 : delayMs;
      const args = [
        pythonScriptPath,
        'wayland-portal',
        '--delay-ms',
        String(remainingDelay),
      ];
      if (tokenFilePath) {
        args.push('--token-file', tokenFilePath);
      }
      const res = await runExecFile(execFileFn, pythonBin, args, { env, timeout: 60000 });
      const parsed = parseHelperJson(res.stdout);
      if (parsed && parsed.ok) {
        return { pasted: true, method: parsed.method || 'wayland-portal', warning: '' };
      }
      if (parsed && (parsed.reason === 'denied' || parsed.reason === 'no-keyboard-device')) {
        return {
          pasted: false,
          method: 'wayland-portal',
          warning: WAYLAND_PORTAL_DENIED_WARNING,
        };
      }
    }

    return {
      pasted: false,
      method: 'none',
      warning: WAYLAND_UNAVAILABLE_WARNING,
    };
  }

  // X11 session
  const x11DelayMs = Math.min(delayMs, 80);
  let waitedX11 = false;
  if (hasHelperScript) {
    waitedX11 = true;
    const res = await runExecFile(
      execFileFn,
      pythonBin,
      [pythonScriptPath, 'x11-xtest', '--delay-ms', String(x11DelayMs)],
      { env, timeout: 4000 }
    );
    const parsed = parseHelperJson(res.stdout);
    if (parsed && parsed.ok) {
      return { pasted: true, method: parsed.method || 'x11-xtest', warning: '' };
    }
  }

  const xdotoolBin = findExecutable('xdotool', env, existsSyncFn);
  if (xdotoolBin) {
    if (!waitedX11 && x11DelayMs > 0) {
      await sleepFn(x11DelayMs);
    }
    const res = await runExecFile(
      execFileFn,
      xdotoolBin,
      ['key', '--clearmodifiers', 'ctrl+v'],
      { env, timeout: 3000 }
    );
    if (res.ok) {
      return { pasted: true, method: 'xdotool', warning: '' };
    }
  }

  return {
    pasted: false,
    method: 'none',
    warning: X11_UNAVAILABLE_WARNING,
  };
}

module.exports = {
  WAYLAND_PORTAL_DENIED_WARNING,
  WAYLAND_UNAVAILABLE_WARNING,
  X11_UNAVAILABLE_WARNING,
  isWaylandSession,
  isGnomeOrKdeDesktop,
  findExecutable,
  parseHelperJson,
  pasteOnLinux,
};
