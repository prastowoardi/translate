const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CUSTOM_KEYBINDING_PATH,
  toGtkAccelerator,
  parseGsettingsStringArray,
  formatGsettingsStringArray,
  syncGnomeCustomShortcut,
  removeGnomeCustomShortcut,
} = require('../src/services/linuxShortcut');

test('toGtkAccelerator converts Electron shortcuts to GTK keybindings', () => {
  assert.equal(toGtkAccelerator('Alt+Shift+E'), '<Shift><Alt>e');
  assert.equal(toGtkAccelerator('CommandOrControl+Shift+E'), '<Control><Shift>e');
  assert.equal(toGtkAccelerator('Control+Alt+Space'), '<Control><Alt>space');
  assert.equal(toGtkAccelerator('Super+F8'), '<Super>F8');
  assert.equal(toGtkAccelerator('Control+Shift+/'), '<Control><Shift>slash');
  assert.equal(toGtkAccelerator('invalid-key'), '');
});

test('parseGsettingsStringArray and formatGsettingsStringArray round-trip cleanly', () => {
  assert.deepEqual(parseGsettingsStringArray('@as []'), []);
  assert.equal(formatGsettingsStringArray([]), '@as []');

  const raw = "['/org/example/custom0/', '/org/example/custom1/']";
  const parsed = parseGsettingsStringArray(raw);
  assert.deepEqual(parsed, ['/org/example/custom0/', '/org/example/custom1/']);
  assert.equal(formatGsettingsStringArray(parsed), raw);
});

test('syncGnomeCustomShortcut preserves existing keybindings and writes Translate binding', () => {
  const calls = [];
  const state = {
    list: "'/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom0/'",
  };

  const mockExec = (_cmd, args) => {
    calls.push(args);
    if (args[0] === 'list-schemas') {
      return 'org.gnome.settings-daemon.plugins.media-keys\n';
    }
    if (args[0] === 'get') {
      return `[${state.list}]`;
    }
    if (args[0] === 'set' && args[2] === 'custom-keybindings') {
      state.list = args[3];
    }
    return '';
  };

  const res = syncGnomeCustomShortcut({
    shortcutStr: 'Alt+Shift+E',
    triggerScriptPath: '/tmp/trigger-linux.sh',
    env: { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
    execSyncFn: mockExec,
    existsSyncFn: () => true,
  });

  assert.equal(res.synced, true);
  assert.equal(res.binding, '<Shift><Alt>e');
  assert.ok(state.list.includes('/custom0/'));
  assert.ok(state.list.includes(CUSTOM_KEYBINDING_PATH));
  assert.ok(calls.some((a) => a[0] === 'set' && a[2] === 'binding' && a[3] === '<Shift><Alt>e'));
});

test('removeGnomeCustomShortcut removes only Translate custom keybinding', () => {
  let updatedList = '';
  let resetCalled = false;
  const mockExec = (_cmd, args) => {
    if (args[0] === 'get') {
      return `['/org/custom0/', '${CUSTOM_KEYBINDING_PATH}']`;
    }
    if (args[0] === 'set' && args[2] === 'custom-keybindings') {
      updatedList = args[3];
    }
    if (args[0] === 'reset-recursively') {
      resetCalled = true;
    }
    return '';
  };

  const removed = removeGnomeCustomShortcut({ execSyncFn: mockExec });
  assert.equal(removed, true);
  assert.equal(updatedList, "['/org/custom0/']");
  assert.equal(resetCalled, true);
});
