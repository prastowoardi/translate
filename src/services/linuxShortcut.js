const fs = require('fs');
const { execFileSync } = require('child_process');
const { parseShortcut } = require('./shortcuts');

const MEDIA_KEYS_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys';
const CUSTOM_KEYBINDING_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys.custom-keybinding';
const CUSTOM_KEYBINDING_PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/com-translate-app/';

const GTK_KEY_MAP = {
  Enter: 'Return',
  Space: 'space',
  Tab: 'Tab',
  Backspace: 'BackSpace',
  Delete: 'Delete',
  Escape: 'Escape',
  Up: 'Up',
  Down: 'Down',
  Left: 'Left',
  Right: 'Right',
  '-': 'minus',
  '=': 'equal',
  '[': 'bracketleft',
  ']': 'bracketright',
  '\\': 'backslash',
  ';': 'semicolon',
  "'": 'apostrophe',
  ',': 'comma',
  '.': 'period',
  '/': 'slash',
  '`': 'grave',
};

/**
 * Convert an Electron accelerator string (e.g. "Alt+Shift+E") to a GTK/GNOME
 * keybinding string (e.g. "<Shift><Alt>e"). Returns '' if invalid.
 */
function toGtkAccelerator(shortcutStr) {
  const parsed = parseShortcut(shortcutStr, 'linux');
  if (!parsed) return '';

  let mods = '';
  if (parsed.ctrl) mods += '<Control>';
  if (parsed.shift) mods += '<Shift>';
  if (parsed.alt) mods += '<Alt>';
  if (parsed.meta) mods += '<Super>';

  let key = parsed.key;
  if (/^[A-Z]$/.test(key)) {
    key = key.toLowerCase();
  } else if (GTK_KEY_MAP[key]) {
    key = GTK_KEY_MAP[key];
  }

  return `${mods}${key}`;
}

/**
 * Parse the array output of `gsettings get ... custom-keybindings`.
 */
function parseGsettingsStringArray(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '@as []' || trimmed === '[]') return [];
  const matches = [];
  const regex = /'([^']*)'/g;
  let match;
  while ((match = regex.exec(trimmed)) !== null) {
    matches.push(match[1]);
  }
  return matches;
}

function formatGsettingsStringArray(items) {
  if (!items || items.length === 0) return '@as []';
  return `[${items.map((item) => `'${String(item).replace(/'/g, "\\'")}'`).join(', ')}]`;
}

function isGnomeDesktop(env = process.env) {
  const desktop = `${env.XDG_CURRENT_DESKTOP || ''} ${env.XDG_SESSION_DESKTOP || ''} ${env.DESKTOP_SESSION || ''}`.toLowerCase();
  return desktop.includes('gnome') || desktop.includes('ubuntu') || desktop.includes('unity');
}

/**
 * Register or update a GNOME custom keybinding that invokes `triggerScriptPath`.
 * Returns `{ synced: boolean, binding?: string, error?: string }`.
 */
function syncGnomeCustomShortcut({
  shortcutStr,
  triggerScriptPath,
  env = process.env,
  execSyncFn = execFileSync,
  existsSyncFn = fs.existsSync,
} = {}) {
  if (!isGnomeDesktop(env)) {
    return { synced: false, error: 'not-gnome' };
  }
  if (!triggerScriptPath || !existsSyncFn(triggerScriptPath)) {
    return { synced: false, error: 'missing-trigger-script' };
  }

  const binding = toGtkAccelerator(shortcutStr);
  if (!binding) {
    return { synced: false, error: 'invalid-shortcut' };
  }

  try {
    const schemas = execSyncFn('gsettings', ['list-schemas'], { encoding: 'utf8', timeout: 2000 });
    if (!schemas.includes(MEDIA_KEYS_SCHEMA)) {
      return { synced: false, error: 'schema-unavailable' };
    }

    const currentRaw = execSyncFn('gsettings', ['get', MEDIA_KEYS_SCHEMA, 'custom-keybindings'], {
      encoding: 'utf8',
      timeout: 2000,
    });
    const list = parseGsettingsStringArray(currentRaw);
    if (!list.includes(CUSTOM_KEYBINDING_PATH)) {
      list.push(CUSTOM_KEYBINDING_PATH);
      execSyncFn(
        'gsettings',
        ['set', MEDIA_KEYS_SCHEMA, 'custom-keybindings', formatGsettingsStringArray(list)],
        { encoding: 'utf8', timeout: 2000 }
      );
    }

    const targetSchema = `${CUSTOM_KEYBINDING_SCHEMA}:${CUSTOM_KEYBINDING_PATH}`;
    const command = `/usr/bin/env bash "${triggerScriptPath}"`;
    execSyncFn('gsettings', ['set', targetSchema, 'name', 'Translate'], { encoding: 'utf8', timeout: 2000 });
    execSyncFn('gsettings', ['set', targetSchema, 'command', command], { encoding: 'utf8', timeout: 2000 });
    execSyncFn('gsettings', ['set', targetSchema, 'binding', binding], { encoding: 'utf8', timeout: 2000 });

    return { synced: true, binding };
  } catch (err) {
    return { synced: false, error: err && err.message ? err.message : 'gsettings-failed' };
  }
}

/**
 * Remove the Translate GNOME custom keybinding if present.
 */
function removeGnomeCustomShortcut({ execSyncFn = execFileSync } = {}) {
  try {
    const currentRaw = execSyncFn('gsettings', ['get', MEDIA_KEYS_SCHEMA, 'custom-keybindings'], {
      encoding: 'utf8',
      timeout: 2000,
    });
    const list = parseGsettingsStringArray(currentRaw);
    if (!list.includes(CUSTOM_KEYBINDING_PATH)) {
      return false;
    }
    const next = list.filter((item) => item !== CUSTOM_KEYBINDING_PATH);
    execSyncFn(
      'gsettings',
      ['set', MEDIA_KEYS_SCHEMA, 'custom-keybindings', formatGsettingsStringArray(next)],
      { encoding: 'utf8', timeout: 2000 }
    );
    const targetSchema = `${CUSTOM_KEYBINDING_SCHEMA}:${CUSTOM_KEYBINDING_PATH}`;
    execSyncFn('gsettings', ['reset-recursively', targetSchema], { encoding: 'utf8', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  CUSTOM_KEYBINDING_PATH,
  toGtkAccelerator,
  parseGsettingsStringArray,
  formatGsettingsStringArray,
  isGnomeDesktop,
  syncGnomeCustomShortcut,
  removeGnomeCustomShortcut,
};
