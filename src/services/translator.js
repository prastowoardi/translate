const { getLanguageName } = require('./languages');

const translationCache = new Map();

function getCachedTranslation(key) {
  return translationCache.get(key);
}

function setCachedTranslation(key, value) {
  if (translationCache.size >= 100) {
    const oldestKey = translationCache.keys().next().value;
    translationCache.delete(oldestKey);
  }
  translationCache.set(key, value);
}

const TONE_INSTRUCTIONS = {
  natural: 'Natural, conversational, and clear for everyday messaging (avoid robotic literal translation).',
  casual: 'Casual, friendly, warm, and relaxed as if chatting with a friend or close colleague.',
  polite: 'Polite, respectful, and professional—suitable for work chats, clients, or elders.',
  concise: 'Short, direct, and natural for quick chat replies.',
};

const GEMINI_FALLBACK_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
];

function startsWithLowercaseLetter(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  const match = trimmed.match(/^[^\p{L}\p{N}@#]*(\p{L})/u);
  if (!match) return false;
  const ch = match[1];
  return ch === ch.toLowerCase() && ch !== ch.toUpperCase();
}

function shouldPreserveWordCasing(restAfterFirstChar) {
  // Preserve acronyms (OK, API, U.S.) and mixed-case names (WhatsApp, MacBook)
  const wordRestMatch = restAfterFirstChar.match(/^((?:[\p{L}\p{N}'’]|\.(?=[\p{L}\p{N}]))*)/u);
  const wordRest = wordRestMatch ? wordRestMatch[1] : '';
  return /\p{Lu}/u.test(wordRest);
}

function lowercaseCharIfAppropriate(prefix, firstChar, rest) {
  if (firstChar === firstChar.toLowerCase() || shouldPreserveWordCasing(rest)) {
    return `${prefix}${firstChar}`;
  }
  return `${prefix}${firstChar.toLowerCase()}`;
}

function applyInputCasing(translation, sourceText, matchInputCasing = true) {
  if (!matchInputCasing || typeof translation !== 'string' || !translation) {
    return translation;
  }
  if (!startsWithLowercaseLetter(sourceText)) {
    return translation;
  }

  let result = translation.replace(/^([^\p{L}\p{N}@#]*)(\p{L})([\s\S]*)$/u, (full, prefix, firstChar, rest) => {
    return `${lowercaseCharIfAppropriate(prefix, firstChar, rest)}${rest}`;
  });

  // Also avoid capitalizing after sentence-ending punctuation (., ?, !)
  result = result.replace(
    /([.!?]+["'”’)\]]*\s[^\p{L}\p{N}@#]*)(\p{L})/gu,
    (full, sep, ch, offset, str) => {
      const rest = str.slice(offset + full.length);
      return lowercaseCharIfAppropriate(sep, ch, rest);
    }
  );

  return result;
}

function buildPrompt({ text, sourceLang, targetLang, tone, explain, languages, matchInputCasing = true }) {
  const isSmartIdEn = targetLang === 'id-en-auto';
  const targetName = isSmartIdEn ? 'English or Indonesian' : getLanguageName(targetLang, languages);
  const sourceName = sourceLang && sourceLang !== 'auto' ? getLanguageName(sourceLang, languages) : 'auto-detected language';
  const toneGuide = TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.natural;

  const taskInstruction = isSmartIdEn
    ? `Auto-detect the message language. If it is Indonesian, translate it into natural English (Tone: ${toneGuide}). If it is English or any other language, translate it into natural Indonesian (Tone: ${toneGuide}).`
    : `Translate the message from ${sourceName} into ${targetName}. Keep meaning, slang, and intent accurate. Tone: ${toneGuide}`;

  const explainInstruction = explain
    ? 'Also provide a brief 1-2 sentence explanation in Indonesian about any slang, idiom, tone, or nuance in the message.'
    : 'Set "explanation" to an empty string "".';

  const lines = [
    taskInstruction,
    'Preserve emojis, formatting, line breaks, @mentions, URLs, and technical/product terms if appropriate.',
  ];
  if (matchInputCasing) {
    lines.push(
      'Match the input casing style: if the input starts with a lowercase letter, start the translation with a lowercase letter and avoid capitalizing after sentence punctuation (., ?, !) as well (keep acronyms like OK, API, URL uppercase).'
    );
  }
  lines.push(
    explainInstruction,
    'Respond ONLY with a valid JSON object using this exact shape:',
    '{"translation":"<translated text>","detectedLanguage":"<ISO code like id, en, zh-CN>","targetLanguageUsed":"<ISO code like id or en>","explanation":"<optional short note or empty string>"}',
    '',
    'Message:',
    text
  );

  return lines.join('\n');
}

function parseAiJsonResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Respons AI kosong.');
  }

  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed.translation === 'string') {
      return {
        translation: parsed.translation.trim(),
        detectedLanguage: typeof parsed.detectedLanguage === 'string' ? parsed.detectedLanguage : '',
        targetLanguageUsed: typeof parsed.targetLanguageUsed === 'string' ? parsed.targetLanguageUsed : '',
        explanation: typeof parsed.explanation === 'string' ? parsed.explanation.trim() : '',
      };
    }
  } catch {
    // Fallback if response is plain text instead of strict JSON
  }

  return {
    translation: trimmed,
    detectedLanguage: '',
    targetLanguageUsed: '',
    explanation: '',
  };
}

function isTransientGeminiError(status, message = '') {
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) return true;
  return /high demand|overloaded|unavailable|no longer available|not found|resource_exhausted/i.test(message);
}

async function callGeminiModel({ model, apiKey, prompt }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (networkErr) {
    networkErr.transient = true;
    throw networkErr;
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMsg = payload?.error?.message || `HTTP ${response.status}`;
    const err = new Error(`Gemini API error: ${apiMsg}`);
    err.status = response.status;
    err.transient = isTransientGeminiError(response.status, apiMsg);
    throw err;
  }

  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  return parseAiJsonResponse(rawText);
}

async function translateWithGemini({
  text,
  sourceLang = 'auto',
  targetLang = 'id-en-auto',
  mode = 'read',
  tone = 'natural',
  explain = false,
  matchInputCasing = true,
  languages = [],
  geminiApiKey = '',
  geminiModel = 'gemini-flash-lite-latest',
}) {
  if (!geminiApiKey || !geminiApiKey.trim()) {
    throw new Error('Gemini API Key belum diisi. Buka Settings untuk memasukkan API Key gratis dari Google AI Studio.');
  }

  const preferred = (geminiModel || 'gemini-flash-lite-latest').trim();
  const candidates = [...new Set([preferred, ...GEMINI_FALLBACK_MODELS])];
  const prompt = buildPrompt({ text, sourceLang, targetLang, mode, tone, explain, languages, matchInputCasing });
  const apiKey = geminiApiKey.trim();

  let lastError;
  for (const model of candidates) {
    try {
      const parsed = await callGeminiModel({ model, apiKey, prompt });
      return {
        engine: 'gemini',
        modelUsed: model,
        ...parsed,
        translation: applyInputCasing(parsed.translation, text, matchInputCasing),
      };
    } catch (err) {
      lastError = err;
      if (!err.transient) {
        throw err;
      }
    }
  }

  throw lastError || new Error('Semua model Gemini sedang sibuk. Coba lagi sebentar.');
}

async function translateText(params) {
  const text = typeof params?.text === 'string' ? params.text.trim() : '';
  if (!text) {
    throw new Error('Teks yang ingin diterjemahkan masih kosong.');
  }

  const matchInputCasing = params.matchInputCasing !== false;
  const cacheKey = JSON.stringify([
    'gemini',
    params.sourceLang || 'auto',
    params.targetLang || 'id-en-auto',
    params.mode || 'read',
    params.tone || 'natural',
    Boolean(params.explain),
    matchInputCasing,
    text,
  ]);
  const cached = getCachedTranslation(cacheKey);
  if (cached) return cached;

  const result = await translateWithGemini({ ...params, text, matchInputCasing });
  setCachedTranslation(cacheKey, result);
  return result;
}

module.exports = {
  translateText,
  translateWithGemini,
  buildPrompt,
  parseAiJsonResponse,
  startsWithLowercaseLetter,
  applyInputCasing,
};
