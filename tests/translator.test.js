const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDefaultLanguages, getLanguageName } = require('../src/services/languages');
const {
  buildPrompt,
  buildFastPrompt,
  parseAiJsonResponse,
  translateText,
  translateWithGemini,
  startsWithLowercaseLetter,
  applyInputCasing,
  buildCandidateModels,
  getThinkingConfigForModel,
  _resetModelHealthState,
} = require('../src/services/translator');
const { createStore } = require('../src/services/store');
const {
  normalizeShortcut,
  eventToShortcut,
  matchesShortcutEvent,
  formatShortcutForDisplay,
  hasMacOptionSymbolRisk,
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
    assert.equal(initial.shortcutTranslate, 'CommandOrControl+Shift+E');
    assert.equal(initial.shortcutPasteToChat, 'CommandOrControl+Shift+Enter');

    const updated = store.saveSettings({ shortcutPasteToChat: 'Alt+Enter' });
    assert.equal(updated.shortcutPasteToChat, 'Alt+Enter');
    assert.equal(store.getSettings().shortcutPasteToChat, 'Alt+Enter');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('store migrates legacy Alt+Shift+E on macOS once while preserving explicit user choice later', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'translate-migrate-test-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'settings.json'),
      JSON.stringify({ shortcutTranslate: 'Alt+Shift+E' }, null, 2),
      'utf8'
    );
    const store = createStore(tmpDir);
    const migrated = store.getSettings();
    if (process.platform === 'darwin') {
      assert.equal(migrated.shortcutTranslate, 'CommandOrControl+Shift+E');
      assert.equal(migrated.shortcutSafeMigrated, true);
    } else {
      assert.equal(migrated.shortcutTranslate, 'Alt+Shift+E');
    }

    const explicit = store.saveSettings({ shortcutTranslate: 'Alt+Shift+E' });
    assert.equal(explicit.shortcutTranslate, 'Alt+Shift+E');
    assert.equal(store.getSettings().shortcutTranslate, 'Alt+Shift+E');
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

  // macOS Option+letter symbol risk detection
  assert.equal(hasMacOptionSymbolRisk('Alt+Shift+E', 'darwin'), true);
  assert.equal(hasMacOptionSymbolRisk('Alt+E', 'darwin'), true);
  assert.equal(hasMacOptionSymbolRisk('Alt+Shift+Enter', 'darwin'), false);
  assert.equal(hasMacOptionSymbolRisk('CommandOrControl+Shift+E', 'darwin'), false);
  assert.equal(hasMacOptionSymbolRisk('Alt+Shift+E', 'win32'), false);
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

test('buildCandidateModels deduplicates alias groups and getThinkingConfigForModel maps per-model thinking', () => {
  _resetModelHealthState();
  const candidates = buildCandidateModels('gemini-flash-lite-latest');
  assert.equal(candidates.includes('gemini-3.5-flash-lite'), false);
  assert.deepEqual(candidates, [
    'gemini-flash-lite-latest',
    'gemini-3.5-flash',
    'gemini-3-flash-preview',
    'gemini-3.6-flash',
    'gemini-3.1-flash-lite',
    'gemini-3.8-flash',
  ]);

  assert.equal(getThinkingConfigForModel('gemini-flash-lite-latest'), null);
  assert.equal(getThinkingConfigForModel('gemini-3.5-flash-lite'), null);
  assert.deepEqual(getThinkingConfigForModel('gemini-3.1-flash-lite'), { thinkingLevel: 'minimal' });
  assert.deepEqual(getThinkingConfigForModel('gemini-3-flash-preview'), { thinkingLevel: 'minimal' });
  assert.deepEqual(getThinkingConfigForModel('gemini-3.5-flash'), { thinkingLevel: 'minimal' });
  assert.deepEqual(getThinkingConfigForModel('gemini-3.6-flash'), { thinkingLevel: 'minimal' });
  assert.deepEqual(getThinkingConfigForModel('gemini-3.8-flash'), { thinkingLevel: 'minimal' });
  assert.deepEqual(getThinkingConfigForModel('gemini-2.5-flash-lite'), { thinkingBudget: 0 });
});

test('buildFastPrompt omits JSON schema and supports smart ID-EN + tone + casing', () => {
  const prompt = buildFastPrompt({
    text: 'besok kita meeting ya',
    sourceLang: 'auto',
    targetLang: 'id-en-auto',
    tone: 'casual',
    matchInputCasing: true,
    languages: getDefaultLanguages(),
  });
  assert.match(prompt, /Output ONLY the translated text/);
  assert.doesNotMatch(prompt, /targetLanguageUsed/);
  assert.match(prompt, /Casual, friendly/);
  assert.match(prompt, /Match input casing/);
});

test('translateWithGemini streams SSE chunks with progressive casing and demotes slow primary model', async () => {
  _resetModelHealthState();
  const origFetch = globalThis.fetch;
  const requestedModels = [];

  try {
    globalThis.fetch = async (url, init) => {
      const modelMatch = url.match(/models\/([^:]+):/);
      const model = decodeURIComponent(modelMatch[1]);
      requestedModels.push({ model, isStream: url.includes(':streamGenerateContent') });

      if (model === 'gemini-flash-lite-latest') {
        // Simulate stalled primary model until aborted by hedge winner
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }

      const sseBody = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          controller.enqueue(
            enc.encode(
              'data: ' +
                JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Tomorrow ' }] } }] }) +
                '\n\n'
            )
          );
          controller.enqueue(
            enc.encode(
              'data: ' +
                JSON.stringify({ candidates: [{ content: { parts: [{ text: 'we meet.' }] } }] }) +
                '\n\n'
            )
          );
          controller.close();
        },
      });

      return new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const chunks = [];
    const res1 = await translateWithGemini({
      text: 'besok kita ketemu.',
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-flash-lite-latest',
      hedgeDelayMs: 25,
      onChunk: (txt) => chunks.push(txt),
    });

    assert.equal(res1.modelUsed, 'gemini-3.5-flash');
    assert.equal(res1.translation, 'tomorrow we meet.');
    assert.deepEqual(chunks, ['tomorrow ', 'tomorrow we meet.']);
    assert.deepEqual(requestedModels, [
      { model: 'gemini-flash-lite-latest', isStream: true },
      { model: 'gemini-3.5-flash', isStream: true },
    ]);

    // Second call skips the slow primary model immediately
    requestedModels.length = 0;
    const chunks2 = [];
    const res2 = await translateWithGemini({
      text: 'besok kita ketemu lagi.',
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-flash-lite-latest',
      hedgeDelayMs: 25,
      onChunk: (txt) => chunks2.push(txt),
    });
    assert.equal(res2.modelUsed, 'gemini-3.5-flash');
    assert.deepEqual(requestedModels, [{ model: 'gemini-3.5-flash', isStream: true }]);

    // Primary claiming win AFTER secondary starts must survive aborting secondary
    _resetModelHealthState();
    globalThis.fetch = async (url, init) => {
      const modelMatch = url.match(/models\/([^:]+):/);
      const model = decodeURIComponent(modelMatch[1]);
      if (model === 'gemini-3.5-flash') {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      const sseBody = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          setTimeout(() => {
            controller.enqueue(
              enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Fast ' }] } }] }) + '\n\n')
            );
          }, 30);
          setTimeout(() => {
            controller.enqueue(
              enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'win.' }] } }] }) + '\n\n')
            );
            controller.close();
          }, 60);
        },
      });
      return new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };
    const chunks3 = [];
    const res3 = await translateWithGemini({
      text: 'tes balapan.',
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-flash-lite-latest',
      hedgeDelayMs: 10,
      onChunk: (txt) => chunks3.push(txt),
    });
    assert.equal(res3.modelUsed, 'gemini-flash-lite-latest');
    assert.equal(res3.translation, 'fast win.');
    assert.deepEqual(chunks3, ['fast ', 'fast win.']);
  } finally {
    globalThis.fetch = origFetch;
    _resetModelHealthState();
  }
});

test('translateWithGemini cools down failing model, retries without unsupported thinkingConfig, and honors abort signal', async () => {
  _resetModelHealthState();
  const origFetch = globalThis.fetch;
  const calls = [];

  try {
    globalThis.fetch = async (url, init) => {
      const modelMatch = url.match(/models\/([^:]+):/);
      const model = decodeURIComponent(modelMatch[1]);
      const body = JSON.parse(init.body);
      calls.push({ model, thinkingConfig: body.generationConfig.thinkingConfig });

      if (model === 'gemini-flash-lite-latest') {
        return new Response(JSON.stringify({ error: { message: 'high demand' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (model === 'gemini-3.5-flash' && body.generationConfig.thinkingConfig) {
        return new Response(JSON.stringify({ error: { message: 'Invalid argument: thinking not supported' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      translation: 'Halo dunia',
                      detectedLanguage: 'en',
                      targetLanguageUsed: 'id',
                      explanation: '',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res1 = await translateWithGemini({
      text: 'Hello world',
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-flash-lite-latest',
      hedgeDelayMs: 0,
    });
    assert.equal(res1.modelUsed, 'gemini-3.5-flash');
    assert.equal(res1.translation, 'Halo dunia');
    // 503 on flash-lite -> 400 with thinking on 3.5-flash -> 200 without thinking on 3.5-flash
    assert.deepEqual(
      calls.map((c) => [c.model, Boolean(c.thinkingConfig)]),
      [
        ['gemini-flash-lite-latest', false],
        ['gemini-3.5-flash', true],
        ['gemini-3.5-flash', false],
      ]
    );

    // Second call skips cooled-down gemini-flash-lite-latest and unsupported thinkingConfig immediately
    calls.length = 0;
    const res2 = await translateWithGemini({
      text: 'Hello again',
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-flash-lite-latest',
      hedgeDelayMs: 0,
    });
    assert.equal(res2.modelUsed, 'gemini-3.5-flash');
    assert.deepEqual(
      calls.map((c) => [c.model, Boolean(c.thinkingConfig)]),
      [['gemini-3.5-flash', false]]
    );

    // Caller abort cancels immediately without fallback
    calls.length = 0;
    const ctrl = new AbortController();
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    setTimeout(() => ctrl.abort(), 20);
    await assert.rejects(
      () =>
        translateWithGemini({
          text: 'Cancel me',
          geminiApiKey: 'test-key',
          signal: ctrl.signal,
          hedgeDelayMs: 0,
        }),
      (err) => err.name === 'AbortError'
    );
  } finally {
    globalThis.fetch = origFetch;
    _resetModelHealthState();
  }
});
