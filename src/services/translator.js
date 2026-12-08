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
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
];

// Alias groups that resolve to the same backend model; avoid trying two aliases sequentially.
const MODEL_EQUIVALENCE_GROUPS = {
  'gemini-flash-lite-latest': '3.5-flash-lite',
  'gemini-3.5-flash-lite': '3.5-flash-lite',
  'gemini-3.1-flash-lite': '3.1-flash-lite',
  'gemini-3.1-flash-lite-preview': '3.1-flash-lite',
};

const HEDGE_DELAY_MS = 2400;
const TRANSIENT_COOLDOWN_MS = 45000;
const NOT_FOUND_COOLDOWN_MS = 600000;

const modelCooldownUntil = new Map();
const unsupportedThinkingModels = new Set();

function getModelTimeoutMs(textLength = 0) {
  return Math.min(10000, Math.max(4500, 4500 + Math.floor(textLength / 250) * 500));
}

function getThinkingConfigForModel(model) {
  if (!model || unsupportedThinkingModels.has(model)) return null;
  if (/^gemini-2\.5-/i.test(model)) {
    return { thinkingBudget: 0 };
  }
  if (/^gemini-3(?:\.1)?-flash(?:-lite)?(?:-preview)?$/i.test(model)) {
    return { thinkingLevel: 'minimal' };
  }
  if (/^gemini-3\.[678]-flash$/i.test(model)) {
    return { thinkingLevel: 'low' };
  }
  return null;
}

function buildCandidateModels(preferred) {
  const raw = [preferred, ...GEMINI_FALLBACK_MODELS].filter(Boolean);
  const seenModels = new Set();
  const seenGroups = new Set();
  const deduped = [];

  for (const m of raw) {
    if (seenModels.has(m)) continue;
    const group = MODEL_EQUIVALENCE_GROUPS[m];
    if (group && seenGroups.has(group)) continue;
    seenModels.add(m);
    if (group) seenGroups.add(group);
    deduped.push(m);
  }

  const now = Date.now();
  const healthy = [];
  const cooling = [];
  for (const m of deduped) {
    const until = modelCooldownUntil.get(m) || 0;
    if (until > now) {
      cooling.push(m);
    } else {
      healthy.push(m);
    }
  }
  return [...healthy, ...cooling];
}

function recordModelFailure(model, err) {
  if (!model || !err || !err.transient) return;
  const isUnavailable =
    err.status === 404 || /not found|no longer available/i.test(err.message || '');
  const duration = isUnavailable ? NOT_FOUND_COOLDOWN_MS : TRANSIENT_COOLDOWN_MS;
  modelCooldownUntil.set(model, Date.now() + duration);
}

function clearModelCooldown(model) {
  if (model) modelCooldownUntil.delete(model);
}

function combineAbortSignals(signals) {
  const valid = signals.filter(Boolean);
  if (valid.length === 0) return { signal: undefined, cleanup: () => {} };
  if (valid.length === 1) return { signal: valid[0], cleanup: () => {} };

  const controller = new AbortController();
  const onAbort = (ev) => controller.abort(ev?.target?.reason);
  for (const s of valid) {
    if (s.aborted) {
      controller.abort(s.reason);
      return { signal: controller.signal, cleanup: () => {} };
    }
    s.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const s of valid) {
        s.removeEventListener('abort', onAbort);
      }
    },
  };
}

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

async function callGeminiModel({ model, apiKey, prompt, timeoutMs = 5000, signal }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const thinkingConfig = getThinkingConfigForModel(model);

  const doRequest = async (withThinking) => {
    const generationConfig = {
      temperature: 0.3,
      responseMimeType: 'application/json',
    };
    if (withThinking && thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const { signal: combinedSignal, cleanup } = combineAbortSignals([signal, timeoutSignal]);

    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
        signal: combinedSignal,
      });
    } catch (networkErr) {
      if (signal?.aborted) {
        const abortErr = new Error('Terjemahan dibatalkan.');
        abortErr.name = 'AbortError';
        abortErr.abortedByCaller = true;
        throw abortErr;
      }
      networkErr.transient = true;
      throw networkErr;
    } finally {
      cleanup();
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const apiMsg = payload?.error?.message || `HTTP ${response.status}`;
      if (withThinking && thinkingConfig && response.status === 400 && /thinking|invalid argument/i.test(apiMsg)) {
        unsupportedThinkingModels.add(model);
        return doRequest(false);
      }
      const err = new Error(`Gemini API error: ${apiMsg}`);
      err.status = response.status;
      err.transient = isTransientGeminiError(response.status, apiMsg);
      throw err;
    }

    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    return parseAiJsonResponse(rawText);
  };

  return doRequest(Boolean(thinkingConfig));
}

async function runWithHedge({ primaryModel, secondaryModel, apiKey, prompt, timeoutMs, signal, hedgeDelayMs }) {
  const primaryCtrl = new AbortController();
  const secondaryCtrl = new AbortController();
  const { signal: pSig, cleanup: pClean } = combineAbortSignals([signal, primaryCtrl.signal]);
  const { signal: sSig, cleanup: sClean } = combineAbortSignals([signal, secondaryCtrl.signal]);

  let hedgeTimer = null;
  let secondaryStarted = false;
  const triedModels = new Set([primaryModel]);

  const invoke = (model, modelSignal) =>
    callGeminiModel({ model, apiKey, prompt, timeoutMs, signal: modelSignal }).then(
      (parsed) => {
        clearModelCooldown(model);
        return { model, parsed };
      },
      (err) => {
        if (!err.abortedByCaller && !primaryCtrl.signal.aborted && !secondaryCtrl.signal.aborted) {
          recordModelFailure(model, err);
        }
        throw err;
      }
    );

  try {
    const primaryPromise = invoke(primaryModel, pSig);

    if (!secondaryModel || hedgeDelayMs <= 0) {
      try {
        return await primaryPromise;
      } catch (err) {
        err.triedModels = triedModels;
        throw err;
      }
    }

    return await new Promise((resolve, reject) => {
      let settled = false;
      let pending = 1;
      let lastErr = null;

      const finishWin = (winner, loserCtrl) => {
        if (settled) return;
        settled = true;
        clearTimeout(hedgeTimer);
        loserCtrl.abort();
        resolve(winner);
      };

      const finishFail = (err) => {
        if (settled) return;
        if (err.abortedByCaller || !err.transient) {
          settled = true;
          clearTimeout(hedgeTimer);
          primaryCtrl.abort();
          secondaryCtrl.abort();
          err.triedModels = triedModels;
          reject(err);
          return;
        }
        lastErr = err;
        pending -= 1;
        if (pending === 0) {
          settled = true;
          clearTimeout(hedgeTimer);
          lastErr.triedModels = triedModels;
          reject(lastErr);
        }
      };

      primaryPromise.then(
        (res) => finishWin(res, secondaryCtrl),
        finishFail
      );

      hedgeTimer = setTimeout(() => {
        if (settled || signal?.aborted) return;
        secondaryStarted = true;
        triedModels.add(secondaryModel);
        pending += 1;
        invoke(secondaryModel, sSig).then(
          (res) => finishWin(res, primaryCtrl),
          finishFail
        );
      }, hedgeDelayMs);
    });
  } finally {
    clearTimeout(hedgeTimer);
    if (!secondaryStarted) {
      secondaryCtrl.abort();
    }
    pClean();
    sClean();
  }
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
  signal,
  hedgeDelayMs = HEDGE_DELAY_MS,
}) {
  if (!geminiApiKey || !geminiApiKey.trim()) {
    throw new Error('Gemini API Key belum diisi. Buka Settings untuk memasukkan API Key gratis dari Google AI Studio.');
  }

  const preferred = (geminiModel || 'gemini-flash-lite-latest').trim();
  const candidates = buildCandidateModels(preferred);
  const prompt = buildPrompt({ text, sourceLang, targetLang, mode, tone, explain, languages, matchInputCasing });
  const apiKey = geminiApiKey.trim();
  const timeoutMs = getModelTimeoutMs(text.length);

  const formatResult = ({ model, parsed }) => ({
    engine: 'gemini',
    modelUsed: model,
    ...parsed,
    translation: applyInputCasing(parsed.translation, text, matchInputCasing),
  });

  let lastError;
  let triedModels = new Set();
  try {
    const first = await runWithHedge({
      primaryModel: candidates[0],
      secondaryModel: candidates[1],
      apiKey,
      prompt,
      timeoutMs,
      signal,
      hedgeDelayMs,
    });
    return formatResult(first);
  } catch (err) {
    if (err.abortedByCaller || !err.transient) {
      throw err;
    }
    if (err.triedModels) triedModels = err.triedModels;
    lastError = err;
  }

  // Fallback sequentially through any models not already tried
  for (const model of candidates) {
    if (triedModels.has(model)) continue;
    if (signal?.aborted) break;
    try {
      const parsed = await callGeminiModel({ model, apiKey, prompt, timeoutMs, signal });
      clearModelCooldown(model);
      return formatResult({ model, parsed });
    } catch (err) {
      if (err.abortedByCaller) throw err;
      recordModelFailure(model, err);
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

function _resetModelHealthState() {
  modelCooldownUntil.clear();
  unsupportedThinkingModels.clear();
}

module.exports = {
  translateText,
  translateWithGemini,
  buildPrompt,
  parseAiJsonResponse,
  startsWithLowercaseLetter,
  applyInputCasing,
  buildCandidateModels,
  getThinkingConfigForModel,
  _resetModelHealthState,
};
