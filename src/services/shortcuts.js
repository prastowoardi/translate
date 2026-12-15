(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.TranslateShortcuts = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CODE_TO_KEY = {
    Enter: 'Enter',
    NumpadEnter: 'Enter',
    Space: 'Space',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Escape: 'Escape',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backquote: '`',
  };

  const MODIFIER_KEYS = new Set([
    'Shift',
    'ShiftLeft',
    'ShiftRight',
    'Control',
    'ControlLeft',
    'ControlRight',
    'Alt',
    'AltLeft',
    'AltRight',
    'Meta',
    'MetaLeft',
    'MetaRight',
    'OS',
    'CapsLock',
  ]);

  function normalizeKeyToken(raw) {
    if (!raw) return '';
    const trimmed = String(raw).trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (lower === 'return' || lower === 'enter') return 'Enter';
    if (lower === 'space' || lower === 'spacebar' || trimmed === ' ') return 'Space';
    if (lower === 'esc' || lower === 'escape') return 'Escape';
    if (lower === 'tab') return 'Tab';
    if (lower === 'backspace') return 'Backspace';
    if (lower === 'del' || lower === 'delete') return 'Delete';
    if (lower === 'up' || lower === 'arrowup') return 'Up';
    if (lower === 'down' || lower === 'arrowdown') return 'Down';
    if (lower === 'left' || lower === 'arrowleft') return 'Left';
    if (lower === 'right' || lower === 'arrowright') return 'Right';
    if (/^f([1-9]|1[0-2])$/i.test(trimmed)) return trimmed.toUpperCase();
    if (/^[a-z0-9]$/i.test(trimmed)) return trimmed.toUpperCase();
    if (Object.values(CODE_TO_KEY).includes(trimmed)) return trimmed;
    return '';
  }

  function eventToKeyToken(event) {
    if (!event) return '';
    if (MODIFIER_KEYS.has(event.code) || MODIFIER_KEYS.has(event.key)) return '';

    const code = event.code || '';
    if (/^Key([A-Z])$/.test(code)) return code.slice(3);
    if (/^Digit([0-9])$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-2])$/.test(code)) return code;
    if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];

    return normalizeKeyToken(event.key);
  }

  function parseShortcut(shortcutStr, platform = 'darwin') {
    if (!shortcutStr || typeof shortcutStr !== 'string') return null;
    const parts = shortcutStr
      .split('+')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;

    let cmdOrCtrl = false;
    let ctrl = false;
    let alt = false;
    let shift = false;
    let meta = false;
    let key = '';

    for (const part of parts) {
      const lower = part.toLowerCase();
      if (lower === 'commandorcontrol' || lower === 'cmdorctrl') {
        cmdOrCtrl = true;
      } else if (lower === 'command' || lower === 'cmd') {
        meta = true;
      } else if (lower === 'control' || lower === 'ctrl') {
        ctrl = true;
      } else if (lower === 'alt' || lower === 'option' || lower === 'opt') {
        alt = true;
      } else if (lower === 'shift') {
        shift = true;
      } else if (lower === 'super' || lower === 'meta' || lower === 'win') {
        meta = true;
      } else {
        const normalized = normalizeKeyToken(part);
        if (!normalized || key) return null;
        key = normalized;
      }
    }

    if (!key) return null;
    const isFnKey = /^F([1-9]|1[0-2])$/.test(key);
    const hasModifier = cmdOrCtrl || ctrl || alt || shift || meta;
    if (!hasModifier && !isFnKey) return null;

    const isMac = platform === 'darwin';
    const wantMeta = meta || (isMac && cmdOrCtrl);
    const wantCtrl = ctrl || (!isMac && cmdOrCtrl);

    return {
      cmdOrCtrl,
      meta: wantMeta,
      ctrl: wantCtrl,
      alt,
      shift,
      key,
    };
  }

  function normalizeShortcut(shortcutStr, platform = 'darwin') {
    const parsed = parseShortcut(shortcutStr, platform);
    if (!parsed) return '';

    const tokens = [];
    if (parsed.cmdOrCtrl) {
      tokens.push('CommandOrControl');
    } else {
      if (parsed.meta) tokens.push('Command');
      if (parsed.ctrl) tokens.push('Control');
    }
    if (parsed.alt) tokens.push('Alt');
    if (parsed.shift) tokens.push('Shift');
    tokens.push(parsed.key);
    return tokens.join('+');
  }

  function eventToShortcut(event, platform = 'darwin') {
    const key = eventToKeyToken(event);
    if (!key) return '';

    const isFnKey = /^F([1-9]|1[0-2])$/.test(key);
    const hasModifier = Boolean(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);
    if (!hasModifier && !isFnKey) return '';

    const isMac = platform === 'darwin';
    const tokens = [];
    if (isMac) {
      if (event.metaKey) tokens.push('CommandOrControl');
      if (event.ctrlKey) tokens.push('Control');
    } else {
      if (event.ctrlKey) tokens.push('CommandOrControl');
      if (event.metaKey) tokens.push('Super');
    }
    if (event.altKey) tokens.push('Alt');
    if (event.shiftKey) tokens.push('Shift');
    tokens.push(key);
    return tokens.join('+');
  }

  function matchesShortcutEvent(event, shortcutStr, platform = 'darwin') {
    const parsed = parseShortcut(shortcutStr, platform);
    if (!parsed || !event) return false;

    const key = eventToKeyToken(event);
    if (!key || key !== parsed.key) return false;

    return (
      Boolean(event.metaKey) === parsed.meta &&
      Boolean(event.ctrlKey) === parsed.ctrl &&
      Boolean(event.altKey) === parsed.alt &&
      Boolean(event.shiftKey) === parsed.shift
    );
  }

  function formatShortcutForDisplay(shortcutStr, platform = 'darwin') {
    const parsed = parseShortcut(shortcutStr, platform);
    if (!parsed) return shortcutStr || '';

    const isMac = platform === 'darwin';
    const parts = [];
    if (parsed.cmdOrCtrl) {
      parts.push(isMac ? 'Cmd' : 'Ctrl');
    } else {
      if (parsed.meta) parts.push(isMac ? 'Cmd' : 'Win');
      if (parsed.ctrl) parts.push('Ctrl');
    }
    if (parsed.alt) parts.push(isMac ? 'Option' : 'Alt');
    if (parsed.shift) parts.push('Shift');
    parts.push(parsed.key);
    return parts.join('+');
  }

  function hasMacOptionSymbolRisk(shortcutStr, platform = 'darwin') {
    if (platform !== 'darwin') return false;
    const parsed = parseShortcut(shortcutStr, platform);
    if (!parsed || !parsed.alt || parsed.meta || parsed.ctrl) return false;
    const nonTypingKeys = new Set([
      'Enter',
      'Space',
      'Tab',
      'Escape',
      'Backspace',
      'Delete',
      'Up',
      'Down',
      'Left',
      'Right',
    ]);
    if (nonTypingKeys.has(parsed.key) || /^F([1-9]|1[0-2])$/.test(parsed.key)) {
      return false;
    }
    return true;
  }

  return {
    parseShortcut,
    normalizeShortcut,
    eventToKeyToken,
    eventToShortcut,
    matchesShortcutEvent,
    formatShortcutForDisplay,
    hasMacOptionSymbolRisk,
  };
});
