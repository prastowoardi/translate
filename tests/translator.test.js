const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDefaultLanguages, getLanguageName } = require('../src/services/languages');
const {
  buildPrompt,
  parseAiJsonResponse,
  translateText,
  startsWithLowercaseLetter,
  applyInputCasing,
} = require('../src/services/translator');
const { createStore } = require('../src/services/store');
const {
  normalizeShortcut,
  eventToShortcut,
  matchesShortcutEvent,
  formatShortcutForDisplay,
} = require('../src/services/shortcuts');

test('default languages include Indonesian, English, Chinese Simplified and Traditional', () => {
  const langs = getDefaultLanguages();
  const codes = langs.map((l) => l.code);
  assert.deepEqual(codes, ['id', 'en', 'zh-CN', 'zh-TW']);
  assert.equal(getLanguageName('zh-CN', langs), 'Chinese (Simplified)');
  assert.equal(getLanguageName('id', langs), 'Indonesian');
});

test('parseAiJsonResponse parses fenced JSON and falls back cleanly on plain text', () => {
  const fenced = '```json\n{"translation":"Halo apa kabar?","detectedLanguage":"en","targetLanguageUsed":"id","explanation":"Sapaan santai"}\n```';
  const parsed = parseAiJsonResponse(fenced);
  assert.equal(parsed.translation, 'Halo apa kabar?');
  assert.equal(parsed.detectedLanguage, 'en');
  assert.equal(parsed.targetLanguageUsed, 'id');
  assert.equal(parsed.explanation, 'Sapaan santai');

  const plain = parseAiJsonResponse('Apa kabar hari ini?');
  assert.equal(plain.translation, 'Apa kabar hari ini?');
});

test('buildPrompt includes tone for reply mode and target language', () => {
  const prompt = buildPrompt({
    text: 'Besok kita meeting jam 10 ya',
    sourceLang: 'id',
    targetLang: 'zh-CN',
    mode: 'reply',
    tone: 'polite',
    explain: false,
    languages: getDefaultLanguages(),
  });
  assert.match(prompt, /Chinese \(Simplified\)/);
  assert.match(prompt, /Polite, respectful/);
  assert.match(prompt, /Besok kita meeting jam 10 ya/);
});

test('buildPrompt handles smart ID-EN auto-detect target', () => {
  const prompt = buildPrompt({
    text: 'Selamat pagi',
    sourceLang: 'auto',
    targetLang: 'id-en-auto',
    mode: 'reply',
    tone: 'natural',
    explain: false,
    languages: getDefaultLanguages(),
  });
  assert.match(prompt, /If it is Indonesian, translate it into natural English/);
  assert.match(prompt, /targetLanguageUsed/);
});

test('translateText validates empty input and missing Gemini key', async () => {
  await assert.rejects(
    () => translateText({ text: '   ' }),
    /kosong/
  );
  await assert.rejects(
    () => translateText({ text: 'hello', geminiApiKey: '' }),
    /Gemini API Key/
  );
});

test('store persists settings, custom languages, and deduplicated history', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'translate-test-'));
  try {
    const store = createStore(tmpDir);
    const initial = store.getSettings();
    assert.equal(initial.engine, 'gemini');
    assert.equal(initial.languages.length, 4);

    const updated = store.saveSettings({
      languages: [...initial.languages, { code: 'ja', name: 'Japanese', nativeName: '日本語', short: 'JP' }],
    });
    assert.equal(updated.engine, 'gemini');
    assert.equal(updated.languages.length, 5);

    store.addHistoryItem({
      sourceText: 'Hello',
      translatedText: 'Halo',
      sourceLang: 'en',
      targetLang: 'id',
      engine: 'gemini',
      mode: 'read',
    });
    store.addHistoryItem({
      sourceText: 'Hello',
      translatedText: 'Halo',
      sourceLang: 'en',
      targetLang: 'id',
      engine: 'gemini',
      mode: 'read',
    });
    assert.equal(store.getHistory().length, 1);

    store.clearHistory();
    assert.equal(store.getHistory().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('store defaults include customizable shortcutPasteToChat and persist updates', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'translate-shortcut-test-'));
  try {
    const store = createStore(tmpDir);
    const initial = store.getSettings();
    assert.equal(initial.shortcutTranslate, 'Alt+Shift+E');
    assert.equal(initial.shortcutPasteToChat, 'CommandOrControl+Shift+Enter');

    const updated = store.saveSettings({ shortcutPasteToChat: 'Alt+Enter' });
    assert.equal(updated.shortcutPasteToChat, 'Alt+Enter');
    assert.equal(store.getSettings().shortcutPasteToChat, 'Alt+Enter');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shortcuts normalize, format, record from events, and match including Option-mangled macOS keys', () => {
  assert.equal(normalizeShortcut('cmd+shift+return', 'darwin'), 'Command+Shift+Enter');
  assert.equal(normalizeShortcut('CommandOrControl+Shift+Enter', 'darwin'), 'CommandOrControl+Shift+Enter');
  assert.equal(formatShortcutForDisplay('CommandOrControl+Shift+Enter', 'darwin'), 'Cmd+Shift+Enter');
  assert.equal(formatShortcutForDisplay('CommandOrControl+Shift+Enter', 'win32'), 'Ctrl+Shift+Enter');
  assert.equal(formatShortcutForDisplay('Alt+Shift+E', 'darwin'), 'Option+Shift+E');
  assert.equal(formatShortcutForDisplay('Alt+Shift+E', 'win32'), 'Alt+Shift+E');

  // macOS Cmd+Shift+Enter
  const macCmdShiftEnter = { key: 'Enter', code: 'Enter', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true };
  assert.equal(eventToShortcut(macCmdShiftEnter, 'darwin'), 'CommandOrControl+Shift+Enter');
  assert.equal(matchesShortcutEvent(macCmdShiftEnter, 'CommandOrControl+Shift+Enter', 'darwin'), true);
  assert.equal(matchesShortcutEvent(macCmdShiftEnter, 'Alt+Enter', 'darwin'), false);

  // macOS Option+Shift+Y produces mangled event.key ('Á'), so event.code ('KeyY') must match
  const macOptionShiftY = { key: 'Á', code: 'KeyY', metaKey: false, ctrlKey: false, altKey: true, shiftKey: true };
  assert.equal(eventToShortcut(macOptionShiftY, 'darwin'), 'Alt+Shift+Y');
  assert.equal(matchesShortcutEvent(macOptionShiftY, 'Alt+Shift+Y', 'darwin'), true);

  // Windows Ctrl+Shift+Enter
  const winCtrlShiftEnter = { key: 'Enter', code: 'Enter', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true };
  assert.equal(eventToShortcut(winCtrlShiftEnter, 'win32'), 'CommandOrControl+Shift+Enter');
  assert.equal(matchesShortcutEvent(winCtrlShiftEnter, 'CommandOrControl+Shift+Enter', 'win32'), true);

  // Plain key without modifier is rejected (except F1-F12)
  assert.equal(eventToShortcut({ key: 'a', code: 'KeyA', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, 'darwin'), '');
  assert.equal(eventToShortcut({ key: 'F4', code: 'F4', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, 'darwin'), 'F4');
});

test('applyInputCasing lowercases initial letter only when input starts lowercase and preserves acronyms/brands', () => {
  assert.equal(startsWithLowercaseLetter('halo apa kabar?'), true);
  assert.equal(startsWithLowercaseLetter('"halo"'), true);
  assert.equal(startsWithLowercaseLetter('Halo apa kabar?'), false);
  assert.equal(startsWithLowercaseLetter('@user halo'), false);

  assert.equal(applyInputCasing('Hello, how are you?', 'halo, apa kabar?', true), 'hello, how are you?');
  assert.equal(applyInputCasing("I'm on my way", 'aku lagi di jalan', true), "i'm on my way");
  assert.equal(applyInputCasing('"Yes, sure"', '"ya, tentu"', true), '"yes, sure"');
  assert.equal(applyInputCasing('Hello. How are you? I am fine! Thanks.', 'halo. apa kabar? aku baik! makasih.', true), 'hello. how are you? i am fine! thanks.');
  assert.equal(applyInputCasing('Wait... Let me check! OK. Ready?', 'tunggu... aku cek dulu! ok. siap?', true), 'wait... let me check! OK. ready?');
  assert.equal(applyInputCasing('Check google.com! And WhatsApp me.', 'cek google.com! dan wa aku.', true), 'check google.com! and WhatsApp me.');
  assert.equal(applyInputCasing('Hello, how are you?', 'Halo, apa kabar?', true), 'Hello, how are you?');
  assert.equal(applyInputCasing('Hello. How are you?', 'Halo. Apa kabar?', true), 'Hello. How are you?');
  assert.equal(applyInputCasing('OK, sounds good', 'ok mantap', true), 'OK, sounds good');
  assert.equal(applyInputCasing('API is ready', 'api sudah siap', true), 'API is ready');
  assert.equal(applyInputCasing('U.S. market', 'pasar us', true), 'U.S. market');
  assert.equal(applyInputCasing('WhatsApp me later', 'wa aku nanti', true), 'WhatsApp me later');
  assert.equal(applyInputCasing('Hello, how are you?', 'halo, apa kabar?', false), 'Hello, how are you?');
});

test('buildPrompt respects matchInputCasing option and store persists it', () => {
  const withCasing = buildPrompt({
    text: 'mau makan',
    sourceLang: 'id',
    targetLang: 'en',
    matchInputCasing: true,
    languages: getDefaultLanguages(),
  });
  assert.match(withCasing, /Match the input casing style/);

  const withoutCasing = buildPrompt({
    text: 'mau makan',
    sourceLang: 'id',
    targetLang: 'en',
    matchInputCasing: false,
    languages: getDefaultLanguages(),
  });
  assert.doesNotMatch(withoutCasing, /Match the input casing style/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'translate-casing-test-'));
  try {
    const store = createStore(tmpDir);
    assert.equal(store.getSettings().matchInputCasing, true);
    const updated = store.saveSettings({ matchInputCasing: false });
    assert.equal(updated.matchInputCasing, false);
    assert.equal(store.getSettings().matchInputCasing, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
