const fs = require('fs');
const path = require('path');
const { getDefaultLanguages } = require('./languages');

const DEFAULT_SETTINGS = {
  engine: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-flash-lite-latest',
  shortcutTranslate: 'CommandOrControl+Shift+E',
  shortcutPasteToChat: 'CommandOrControl+Shift+Enter',
  shortcutReply: 'Alt+Shift+R',
  autoCopySelection: true,
  autoReadClipboard: false,
  autoTranslateOnType: true,
  autoTranslateOnCopy: false,
  matchInputCasing: true,
  openOnTrayHover: true,
  launchAtLogin: true,
  defaultReadTarget: 'id-en-auto',
  defaultReplySource: 'auto',
  defaultReplyTarget: 'id-en-auto',
  defaultTone: 'natural',
  theme: 'dark',
  languages: getDefaultLanguages(),
};

function createStore(dataDir) {
  const settingsPath = path.join(dataDir, 'settings.json');
  const historyPath = path.join(dataDir, 'history.json');

  function ensureDir() {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  function readJson(filePath, fallback) {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function writeJson(filePath, data) {
    ensureDir();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  function getSettings() {
    const saved = readJson(settingsPath, {});
    const merged = {
      ...DEFAULT_SETTINGS,
      ...saved,
      engine: 'gemini',
    };
    if (
      process.platform === 'darwin' &&
      !saved.shortcutSafeMigrated &&
      (saved.shortcutTranslate === 'Alt+Shift+E' || saved.shortcutTranslate === 'Alt+Shift+T')
    ) {
      merged.shortcutTranslate = DEFAULT_SETTINGS.shortcutTranslate;
      merged.shortcutSafeMigrated = true;
      writeJson(settingsPath, merged);
    }
    if (!Array.isArray(merged.languages) || merged.languages.length === 0) {
      merged.languages = getDefaultLanguages();
    }
    return merged;
  }

  function saveSettings(partial) {
    const current = getSettings();
    const updated = {
      ...current,
      ...partial,
      engine: 'gemini',
    };
    if (partial.shortcutTranslate !== undefined) {
      updated.shortcutSafeMigrated = true;
    }
    if (!Array.isArray(updated.languages) || updated.languages.length === 0) {
      updated.languages = getDefaultLanguages();
    }
    writeJson(settingsPath, updated);
    return updated;
  }

  function getHistory() {
    const items = readJson(historyPath, []);
    return Array.isArray(items) ? items : [];
  }

  function addHistoryItem(item) {
    const history = getHistory();
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      ...item,
    };
    const filtered = history.filter(
      (h) => !(h.sourceText === entry.sourceText && h.targetLang === entry.targetLang && h.engine === entry.engine)
    );
    const next = [entry, ...filtered].slice(0, 50);
    writeJson(historyPath, next);
    return next;
  }

  function clearHistory() {
    writeJson(historyPath, []);
    return [];
  }

  return {
    getSettings,
    saveSettings,
    getHistory,
    addHistoryItem,
    clearHistory,
  };
}

module.exports = {
  DEFAULT_SETTINGS,
  createStore,
};
