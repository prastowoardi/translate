const DEFAULT_CONFIG = {
  targetLang: 'id-en-auto',
  geminiApiKey: '',
  geminiModel: 'gemini-flash-lite-latest',
  autoTranslateOnSelect: false,
  languages: [
    { code: 'id', name: 'Indonesian', short: 'ID' },
    { code: 'en', name: 'English', short: 'EN' },
    { code: 'zh-CN', name: 'Chinese (Simplified)', short: '简中' },
    { code: 'zh-TW', name: 'Chinese (Traditional)', short: '繁中' },
  ],
};

function getConfig() {
  return new Promise((resolve) => {
    chrome.storage.local.get(DEFAULT_CONFIG, (res) => resolve(res));
  });
}

function getLangName(code, languages) {
  const found = (languages || DEFAULT_CONFIG.languages).find((l) => l.code === code);
  return found ? found.name : code;
}

async function translateGemini(text, targetLang, config) {
  if (!config.geminiApiKey) {
    throw new Error('Gemini API Key belum diisi di ikon ekstensi Translate Web.');
  }

  const prompt =
    targetLang === 'id-en-auto'
      ? `Auto-detect the language. If it is Indonesian, translate it naturally into English. If it is English or any other language, translate it naturally into Indonesian. Return ONLY the translated text without quotes or commentary:\n\n${text}`
      : `Translate this chat/web text naturally into ${getLangName(targetLang, config.languages)}. Return ONLY the translated text without quotes or commentary:\n\n${text}`;

  const preferred = config.geminiModel || 'gemini-flash-lite-latest';
  const candidates = [...new Set([preferred, 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'])];

  let lastErr;
  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey.trim())}`;
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3 },
        }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (netErr) {
      lastErr = netErr;
      continue;
    }

    const payload = await res.json().catch(() => ({}));
    if (res.ok) {
      const translation = payload?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!translation) throw new Error('Respons Gemini kosong.');
      return { engine: 'gemini', translation };
    }
    const msg = payload?.error?.message || `Gemini HTTP ${res.status}`;
    lastErr = new Error(msg);
    const transient = res.status === 429 || res.status >= 500 || /high demand|overloaded|unavailable|no longer available/i.test(msg);
    if (!transient) throw lastErr;
  }
  throw lastErr || new Error('Semua model Gemini sedang sibuk.');
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'MOON_TRANSLATE') return false;

  (async () => {
    try {
      const config = await getConfig();
      const targetLang = msg.targetLang || config.targetLang || 'id-en-auto';
      const text = (msg.text || '').trim();
      if (!text) throw new Error('Teks kosong.');

      const result = await translateGemini(text, targetLang, config);
      sendResponse({ ok: true, result, config });
    } catch (err) {
      sendResponse({ ok: false, error: err.message || 'Gagal menerjemahkan.' });
    }
  })();

  return true;
});
