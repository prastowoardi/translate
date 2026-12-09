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
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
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

const HEDGE_DELAY_MS = 1400;
const TRANSIENT_COOLDOWN_MS = 45000;
const SLOW_COOLDOWN_MS = 180000;
const NOT_FOUND_COOLDOWN_MS = 600000;
const DAILY_QUOTA_COOLDOWN_MS = 3600000;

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
  if (/^gemini-3\.5-flash-lite$/i.test(model)) {
    return null;
  }
  if (/^gemini-3(?:\.\d+)?-flash(?:-lite)?(?:-preview)?$/i.test(model)) {
    return { thinkingLevel: 'minimal' };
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
  const msg = err.message || '';
  const isUnavailable =
    err.status === 404 || /not found|no longer available/i.test(msg);
  const isDailyQuota =
    err.status === 429 && /per\s*day|PerDay/i.test(msg);
  const duration = isUnavailable
    ? NOT_FOUND_COOLDOWN_MS
    : isDailyQuota
      ? DAILY_QUOTA_COOLDOWN_MS
      : TRANSIENT_COOLDOWN_MS;
  modelCooldownUntil.set(model, Date.now() + duration);
}

function recordSlowModel(model) {
  if (!model) return;
  const existing = modelCooldownUntil.get(model) || 0;
  const target = Date.now() + SLOW_COOLDOWN_MS;
  if (target > existing) {
    modelCooldownUntil.set(model, target);
  }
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

function buildFastPrompt({ text, sourceLang, targetLang, tone, languages, matchInputCasing = true }) {
  const isSmartIdEn = targetLang === 'id-en-auto';
  const targetName = isSmartIdEn ? 'English or Indonesian' : getLanguageName(targetLang, languages);
  const sourceName = sourceLang && sourceLang !== 'auto' ? getLanguageName(sourceLang, languages) : 'auto-detected language';
  const toneGuide = TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.natural;

  const taskInstruction = isSmartIdEn
    ? `Auto-detect the message language. If Indonesian, translate to natural English (${toneGuide}). Otherwise translate to natural Indonesian (${toneGuide}).`
    : `Translate from ${sourceName} to ${targetName} (${toneGuide}).`;

  const lines = [
    taskInstruction,
    'Preserve emojis, formatting, line breaks, @mentions, URLs, and technical/product terms.',
  ];
  if (matchInputCasing) {
    lines.push(
      'Match input casing: if input starts lowercase, start lowercase and avoid capitalizing after sentence punctuation (keep acronyms like OK, API, URL uppercase).'
    );
  }
  lines.push('Output ONLY the translated text, with no quotes or extra commentary.', '', text);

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

function extractGeminiPartsText(candidateContainer) {
  const parts = candidateContainer?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
}

async function sendGeminiRequest({ model, apiKey, prompt, timeoutMs = 5000, signal, stream = false, responseMimeType = '' }) {
  const action = stream ? 'streamGenerateContent?alt=sse&' : 'generateContent?';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${action}key=${encodeURIComponent(apiKey)}`;
  const thinkingConfig = getThinkingConfigForModel(model);

  const doRequest = async (withThinking) => {
    const generationConfig = {
      temperature: 0.3,
    };
    if (responseMimeType) {
      generationConfig.responseMimeType = responseMimeType;
    }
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
      cleanup();
      if (signal?.aborted) {
        const abortErr = new Error('Terjemahan dibatalkan.');
        abortErr.name = 'AbortError';
        abortErr.abortedByCaller = true;
        throw abortErr;
      }
      networkErr.transient = true;
      throw networkErr;
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      cleanup();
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

    return { response, cleanup };
  };

  return doRequest(Boolean(thinkingConfig));
}

async function callGeminiModel({ model, apiKey, prompt, timeoutMs = 5000, signal }) {
  const { response, cleanup } = await sendGeminiRequest({
    model,
    apiKey,
    prompt,
    timeoutMs,
    signal,
    stream: false,
    responseMimeType: 'application/json',
  });
  try {
    const payload = await response.json().catch(() => ({}));
    const rawText = extractGeminiPartsText(payload);
    return parseAiJsonResponse(rawText);
  } finally {
    cleanup();
  }
}

async function readGeminiSseStream(response, onText) {
  const contentType = response.headers?.get?.('content-type') || '';
  if (!response.body || (contentType && !contentType.includes('text/event-stream'))) {
    const payload = await response.json().catch(() => ({}));
    const text = extractGeminiPartsText(payload).trim();
    if (!text) throw new Error('Respons AI kosong.');
    if (onText) onText(text);
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const jsonStr = line.slice(5).trim();
    if (!jsonStr || jsonStr === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      return;
    }
    const delta = extractGeminiPartsText(parsed);
    if (delta) {
      fullText += delta;
      if (onText) onText(fullText);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx;
      while ((nlIdx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 1);
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      processLine(buffer);
    }
  } finally {
    reader.releaseLock?.();
  }

  const trimmed = fullText.trim();
  if (!trimmed) {
    throw new Error('Respons AI kosong.');
  }
  return trimmed;
}

async function callGeminiModelStream({ model, apiKey, prompt, timeoutMs = 5000, signal, sourceLang, targetLang, onText }) {
  const { response, cleanup } = await sendGeminiRequest({
    model,
    apiKey,
    prompt,
    timeoutMs,
    signal,
    stream: true,
    responseMimeType: '',
  });
  try {
    const translation = await readGeminiSseStream(response, onText);
    return {
      translation,
      detectedLanguage: sourceLang && sourceLang !== 'auto' ? sourceLang : '',
      targetLanguageUsed: targetLang && targetLang !== 'id-en-auto' ? targetLang : '',
      explanation: '',
    };
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('Terjemahan dibatalkan.');
      abortErr.name = 'AbortError';
      abortErr.abortedByCaller = true;
      throw abortErr;
    }
    if (err.transient === undefined) {
      err.transient = true;
    }
    throw err;
  } finally {
    cleanup();
  }
}

async function runWithHedge({ primaryModel, secondaryModel, apiKey, prompt, timeoutMs, signal, hedgeDelayMs, stream = false, sourceLang, targetLang, onStreamProgress }) {
  const primaryCtrl = new AbortController();
  const secondaryCtrl = new AbortController();
  const { signal: pSig, cleanup: pClean } = combineAbortSignals([signal, primaryCtrl.signal]);
  const { signal: sSig, cleanup: sClean } = combineAbortSignals([signal, secondaryCtrl.signal]);

  let hedgeTimer = null;
  let secondaryStarted = false;
  const triedModels = new Set([primaryModel]);

  const invoke = (model, ownCtrl, modelSignal, onText) => {
    const reqPromise = stream
      ? callGeminiModelStream({ model, apiKey, prompt, timeoutMs, signal: modelSignal, sourceLang, targetLang, onText })
      : callGeminiModel({ model, apiKey, prompt, timeoutMs, signal: modelSignal });
    return reqPromise.then(
      (parsed) => {
        clearModelCooldown(model);
        return { model, parsed };
      },
      (err) => {
        if (err.abortedByCaller && !signal?.aborted) {
          err.abortedByCaller = false;
        }
        if (!err.abortedByCaller && !ownCtrl.signal.aborted) {
          recordModelFailure(model, err);
        }
        throw err;
      }
    );
  };

  try {
    if (!secondaryModel || hedgeDelayMs <= 0) {
      try {
        return await invoke(primaryModel, primaryCtrl, pSig, (partial) => onStreamProgress?.(partial));
      } catch (err) {
        err.triedModels = triedModels;
        throw err;
      }
    }

    return await new Promise((resolve, reject) => {
      let winnerClaimedBy = null;
      let settled = false;
      let pending = 1;
      let lastErr = null;

      const claimWinner = (model, loserCtrl) => {
        if (winnerClaimedBy) return winnerClaimedBy === model;
        winnerClaimedBy = model;
        clearTimeout(hedgeTimer);
        loserCtrl.abort();
        if (model === secondaryModel) {
          recordSlowModel(primaryModel);
        }
        return true;
      };

      const finishWin = (winner, loserCtrl) => {
        if (settled) return;
        claimWinner(winner.model, loserCtrl);
        settled = true;
        resolve(winner);
      };

      const finishFail = (model, err) => {
        if (settled) return;
        if (winnerClaimedBy && winnerClaimedBy !== model && !signal?.aborted) {
          return;
        }
        if (err.abortedByCaller || !err.transient || winnerClaimedBy === model) {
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

      invoke(primaryModel, primaryCtrl, pSig, (partial) => {
        if (claimWinner(primaryModel, secondaryCtrl)) {
          onStreamProgress?.(partial);
        }
      }).then(
        (res) => finishWin(res, secondaryCtrl),
        (err) => finishFail(primaryModel, err)
      );

      hedgeTimer = setTimeout(() => {
        if (settled || winnerClaimedBy || signal?.aborted) return;
        secondaryStarted = true;
        triedModels.add(secondaryModel);
        pending += 1;
        invoke(secondaryModel, secondaryCtrl, sSig, (partial) => {
          if (claimWinner(secondaryModel, primaryCtrl)) {
            onStreamProgress?.(partial);
          }
        }).then(
          (res) => finishWin(res, primaryCtrl),
          (err) => finishFail(secondaryModel, err)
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
  onChunk,
}) {
  if (!geminiApiKey || !geminiApiKey.trim()) {
    throw new Error('Gemini API Key belum diisi. Buka Settings untuk memasukkan API Key gratis dari Google AI Studio.');
  }

  const preferred = (geminiModel || 'gemini-flash-lite-latest').trim();
  const candidates = buildCandidateModels(preferred);
  const useFastStream = typeof onChunk === 'function' && !explain;
  const prompt = useFastStream
    ? buildFastPrompt({ text, sourceLang, targetLang, tone, languages, matchInputCasing })
    : buildPrompt({ text, sourceLang, targetLang, mode, tone, explain, languages, matchInputCasing });
  const apiKey = geminiApiKey.trim();
  const timeoutMs = getModelTimeoutMs(text.length);
  const overallDeadline = Date.now() + Math.max(8500, timeoutMs * 2);

  const emitChunk = useFastStream
    ? (partial) => onChunk(applyInputCasing(partial, text, matchInputCasing))
    : undefined;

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
      stream: useFastStream,
      sourceLang,
      targetLang,
      onStreamProgress: emitChunk,
    });
    return formatResult(first);
  } catch (err) {
    if (err.abortedByCaller || !err.transient) {
      throw err;
    }
    if (err.triedModels) triedModels = err.triedModels;
    lastError = err;
  }

  // Fallback sequentially through any models not already tried, bounded by overall budget
  for (const model of candidates) {
    if (triedModels.has(model)) continue;
    if (signal?.aborted) break;
    const remainingMs = overallDeadline - Date.now();
    if (remainingMs < 1000) break;
    const attemptTimeoutMs = Math.min(timeoutMs, remainingMs);
    try {
      const parsed = useFastStream
        ? await callGeminiModelStream({ model, apiKey, prompt, timeoutMs: attemptTimeoutMs, signal, sourceLang, targetLang, onText: emitChunk })
        : await callGeminiModel({ model, apiKey, prompt, timeoutMs: attemptTimeoutMs, signal });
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
  buildFastPrompt,
  parseAiJsonResponse,
  startsWithLowercaseLetter,
  applyInputCasing,
  buildCandidateModels,
  getThinkingConfigForModel,
  _resetModelHealthState,
};
