const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDefaultLanguages, getLanguageName } = require('../src/services/languages');
const { buildPrompt, parseAiJsonResponse, translateText } = require('../src/services/translator');
const { createStore } = require('../src/services/store');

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
