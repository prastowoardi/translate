const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WAYLAND_PORTAL_DENIED_WARNING,
  WAYLAND_UNAVAILABLE_WARNING,
  X11_UNAVAILABLE_WARNING,
  isWaylandSession,
  isGnomeOrKdeDesktop,
  findExecutable,
  parseHelperJson,
  pasteOnLinux,
} = require('../src/services/linuxPaste');

test('isWaylandSession detects Wayland via XDG_SESSION_TYPE or WAYLAND_DISPLAY', () => {
  assert.equal(isWaylandSession({ XDG_SESSION_TYPE: 'wayland' }), true);
  assert.equal(isWaylandSession({ WAYLAND_DISPLAY: 'wayland-0' }), true);
  assert.equal(isWaylandSession({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }), false);
  assert.equal(isWaylandSession({}), false);
});

test('isGnomeOrKdeDesktop identifies GNOME, Ubuntu, and KDE desktops', () => {
  assert.equal(isGnomeOrKdeDesktop({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }), true);
  assert.equal(isGnomeOrKdeDesktop({ XDG_CURRENT_DESKTOP: 'KDE' }), true);
  assert.equal(isGnomeOrKdeDesktop({ XDG_CURRENT_DESKTOP: 'sway' }), false);
  assert.equal(isGnomeOrKdeDesktop({ XDG_CURRENT_DESKTOP: 'Hyprland' }), false);
});

test('parseHelperJson extracts last valid JSON object from stdout', () => {
  assert.equal(parseHelperJson(''), null);
  assert.deepEqual(parseHelperJson('debug line\n{"ok":true,"method":"wayland-portal"}\n'), {
    ok: true,
    method: 'wayland-portal',
  });
});

test('findExecutable locates binaries in PATH using existsSyncFn', () => {
  const existing = new Set(['/usr/bin/python3', '/usr/local/bin/ydotool']);
  const existsSyncFn = (p) => existing.has(p);
  assert.equal(findExecutable('python3', { PATH: '/bin:/usr/bin' }, existsSyncFn), '/usr/bin/python3');
  assert.equal(findExecutable('ydotool', { PATH: '/usr/bin:/usr/local/bin' }, existsSyncFn), '/usr/local/bin/ydotool');
  assert.equal(findExecutable('wtype', { PATH: '/usr/bin' }, existsSyncFn), '');
});

test('pasteOnLinux on X11 uses x11-xtest helper first and falls back to xdotool', async () => {
  const calls = [];
  const existsSyncFn = (p) => ['/usr/bin/python3', '/usr/bin/xdotool', '/tmp/linux_paste.py'].includes(p);

  const okRes = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn,
    sleepFn: async () => {},
    execFileFn: (cmd, args, _opts, cb) => {
      calls.push([cmd, args]);
      cb(null, JSON.stringify({ ok: true, method: 'x11-xtest' }) + '\n', '');
    },
  });
  assert.equal(okRes.pasted, true);
  assert.equal(okRes.method, 'x11-xtest');
  assert.equal(calls[0][0], '/usr/bin/python3');
  assert.equal(calls[0][1][1], 'x11-xtest');

  const fallbackCalls = [];
  const fallbackRes = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn,
    sleepFn: async () => {},
    execFileFn: (cmd, args, _opts, cb) => {
      fallbackCalls.push([cmd, args]);
      if (cmd === '/usr/bin/python3') {
        cb(null, JSON.stringify({ ok: false, reason: 'unavailable' }) + '\n', '');
      } else {
        cb(null, '', '');
      }
    },
  });
  assert.equal(fallbackRes.pasted, true);
  assert.equal(fallbackRes.method, 'xdotool');
  assert.equal(fallbackCalls.length, 2);

  const failRes = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn: () => false,
    sleepFn: async () => {},
    execFileFn: (_cmd, _args, _opts, cb) => cb(new Error('missing')),
  });
  assert.equal(failRes.pasted, false);
  assert.equal(failRes.warning, X11_UNAVAILABLE_WARNING);
});

test('pasteOnLinux on Wayland supports wayland-portal, denied warning, ydotool, and wlroots wtype', async () => {
  // GNOME Wayland: skips wtype, uses wayland-portal with token file
  const portalCalls = [];
  const portalOk = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME', PATH: '/usr/bin' },
    tokenFilePath: '/tmp/token.json',
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn: (p) => ['/usr/bin/python3', '/usr/bin/wtype', '/tmp/linux_paste.py'].includes(p),
    sleepFn: async () => {},
    execFileFn: (cmd, args, _opts, cb) => {
      portalCalls.push([cmd, args]);
      cb(null, JSON.stringify({ ok: true, method: 'wayland-portal' }) + '\n', '');
    },
  });
  assert.equal(portalOk.pasted, true);
  assert.equal(portalOk.method, 'wayland-portal');
  assert.equal(portalCalls.length, 1);
  assert.ok(portalCalls[0][1].includes('wayland-portal'));
  assert.ok(portalCalls[0][1].includes('/tmp/token.json'));

  // GNOME Wayland denied permission returns helpful warning
  const portalDenied = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn: (p) => ['/usr/bin/python3', '/tmp/linux_paste.py'].includes(p),
    sleepFn: async () => {},
    execFileFn: (_cmd, _args, _opts, cb) => {
      cb(null, JSON.stringify({ ok: false, reason: 'denied' }) + '\n', '');
    },
  });
  assert.equal(portalDenied.pasted, false);
  assert.equal(portalDenied.warning, WAYLAND_PORTAL_DENIED_WARNING);

  // Sway/wlroots uses wtype when present
  const wtypeRes = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'sway', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn: (p) => ['/usr/bin/wtype', '/usr/bin/python3', '/tmp/linux_paste.py'].includes(p),
    sleepFn: async () => {},
    execFileFn: (cmd, _args, _opts, cb) => {
      assert.equal(cmd, '/usr/bin/wtype');
      cb(null, '', '');
    },
  });
  assert.equal(wtypeRes.pasted, true);
  assert.equal(wtypeRes.method, 'wtype');

  // ydotool succeeds when available and daemon is running
  const ydotoolRes = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn: (p) => ['/usr/bin/ydotool', '/usr/bin/python3', '/tmp/linux_paste.py'].includes(p),
    sleepFn: async () => {},
    execFileFn: (cmd, _args, _opts, cb) => {
      assert.equal(cmd, '/usr/bin/ydotool');
      cb(null, '', '');
    },
  });
  assert.equal(ydotoolRes.pasted, true);
  assert.equal(ydotoolRes.method, 'ydotool');

  // No Wayland backend available
  const noneRes = await pasteOnLinux({
    env: { XDG_SESSION_TYPE: 'wayland', PATH: '/usr/bin' },
    pythonScriptPath: '/tmp/linux_paste.py',
    existsSyncFn: () => false,
    sleepFn: async () => {},
    execFileFn: (_cmd, _args, _opts, cb) => cb(new Error('missing')),
  });
  assert.equal(noneRes.pasted, false);
  assert.equal(noneRes.warning, WAYLAND_UNAVAILABLE_WARNING);
});
