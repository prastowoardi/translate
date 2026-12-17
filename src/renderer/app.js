const state = {
  tone: 'natural',
  isPinned: false,
  isTranslating: false,
  requestSeq: 0,
  lastResultMeta: null,
  drawerPinnedOpen: false,
  lastTranslation: '',
  currentView: 'translator',
  settings: null,
  history: [],
  catalog: [],
  platform: 'darwin',
};

const el = {
  translatorView: document.getElementById('translatorView'),
  historyView: document.getElementById('historyView'),
  settingsView: document.getElementById('settingsView'),

  btnLangTrigger: document.getElementById('btnLangTrigger'),
  langSummaryText: document.getElementById('langSummaryText'),
  controlsDrawer: document.getElementById('controlsDrawer'),
  engineBadge: document.getElementById('engineBadge'),
  btnAutoCopyMode: document.getElementById('btnAutoCopyMode'),
  btnPin: document.getElementById('btnPin'),
  btnHistory: document.getElementById('btnHistory'),
  btnSettings: document.getElementById('btnSettings'),
  btnClose: document.getElementById('btnClose'),

  sourceLangSelect: document.getElementById('sourceLangSelect'),
  targetLangSelect: document.getElementById('targetLangSelect'),
  btnSwapLang: document.getElementById('btnSwapLang'),
  quickTargetChips: document.getElementById('quickTargetChips'),

  aiOptionsBar: document.getElementById('aiOptionsBar'),
  tonePills: document.querySelectorAll('.tone-pill'),
  explainToggleWrap: document.getElementById('explainToggleWrap'),
  chkExplain: document.getElementById('chkExplain'),

  sourceInput: document.getElementById('sourceInput'),
  btnPaste: document.getElementById('btnPaste'),
  btnClear: document.getElementById('btnClear'),
  btnTranslate: document.getElementById('btnTranslate'),

  errorBanner: document.getElementById('errorBanner'),
  errorText: document.getElementById('errorText'),
  btnErrorSettings: document.getElementById('btnErrorSettings'),

  outputCard: document.getElementById('outputCard'),
  outputText: document.getElementById('outputText'),
  detectedBadge: document.getElementById('detectedBadge'),
  explanationBox: document.getElementById('explanationBox'),
  btnCopy: document.getElementById('btnCopy'),
  btnCopyClose: document.getElementById('btnCopyClose'),
  btnPasteChat: document.getElementById('btnPasteChat'),

  historyList: document.getElementById('historyList'),
  btnClearHistory: document.getElementById('btnClearHistory'),
  btnBackFromHistory: document.getElementById('btnBackFromHistory'),

  btnBackFromSettings: document.getElementById('btnBackFromSettings'),
  inpGeminiKey: document.getElementById('inpGeminiKey'),
  inpGeminiModel: document.getElementById('inpGeminiModel'),
  btnGetGeminiKey: document.getElementById('btnGetGeminiKey'),
  activeLanguagesList: document.getElementById('activeLanguagesList'),
  selectCatalogLang: document.getElementById('selectCatalogLang'),
  btnAddCatalogLang: document.getElementById('btnAddCatalogLang'),
  inpCustomLangName: document.getElementById('inpCustomLangName'),
  inpCustomLangCode: document.getElementById('inpCustomLangCode'),
  inpCustomLangShort: document.getElementById('inpCustomLangShort'),
  btnAddCustomLang: document.getElementById('btnAddCustomLang'),
  inpShortcutRead: document.getElementById('inpShortcutRead'),
  btnResetShortcutRead: document.getElementById('btnResetShortcutRead'),
  inpShortcutPaste: document.getElementById('inpShortcutPaste'),
  btnResetShortcutPaste: document.getElementById('btnResetShortcutPaste'),
  chkLaunchAtLogin: document.getElementById('chkLaunchAtLogin'),
  chkAutoTranslateOnType: document.getElementById('chkAutoTranslateOnType'),
  chkAutoTranslateOnCopy: document.getElementById('chkAutoTranslateOnCopy'),
  chkOpenOnTrayHover: document.getElementById('chkOpenOnTrayHover'),
  chkAutoCopySelection: document.getElementById('chkAutoCopySelection'),
  chkAutoReadClipboard: document.getElementById('chkAutoReadClipboard'),
  chkMatchInputCasing: document.getElementById('chkMatchInputCasing'),
  selectTheme: document.getElementById('selectTheme'),
  btnRestartApp: document.getElementById('btnRestartApp'),
  settingsSavedMsg: document.getElementById('settingsSavedMsg'),
};

let drawerHoverTimer = null;
let typeTranslateTimer = null;
let settingsSaveTimer = null;
let settingsMsgTimer = null;

function syncWindowSize() {
  if (state.currentView === 'settings' || state.currentView === 'history') {
    window.translateApi.resizeWindow(420, 520);
    return;
  }

  let targetHeight = 212;
  if (state.drawerPinnedOpen || el.controlsDrawer.classList.contains('open')) {
    targetHeight += 98;
  }
  if (!el.outputCard.classList.contains('hidden')) {
    targetHeight += el.explanationBox.classList.contains('hidden') ? 155 : 210;
  }
  if (!el.errorBanner.classList.contains('hidden')) {
    targetHeight += 44;
  }
  window.translateApi.resizeWindow(390, targetHeight);
}

function setDrawerOpen(open, { sticky = false } = {}) {
  if (sticky) {
    state.drawerPinnedOpen = open;
  }
  const shouldOpen = open || state.drawerPinnedOpen;
  el.controlsDrawer.classList.toggle('open', shouldOpen);
  el.btnLangTrigger.classList.toggle('active', shouldOpen);
  syncWindowSize();
}

function switchView(viewName) {
  state.currentView = viewName;
  el.translatorView.classList.toggle('active', viewName === 'translator');
  el.historyView.classList.toggle('active', viewName === 'history');
  el.settingsView.classList.toggle('active', viewName === 'settings');
  syncWindowSize();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
}

function getShortLabel(code) {
  if (!code || code === 'auto') return 'Auto';
  if (code === 'id-en-auto') return 'ID⇄EN';
  const found = (state.settings?.languages || []).find((l) => l.code === code);
  return found ? found.short || found.code : code;
}

function updateSummaryPill() {
  const src = getShortLabel(el.sourceLangSelect.value);
  const dstCode = el.targetLangSelect.value;
  const dst = getShortLabel(dstCode);
  el.langSummaryText.textContent = dstCode === 'id-en-auto' && el.sourceLangSelect.value === 'auto' ? 'Auto (ID⇄EN)' : `${src} → ${dst}`;
}

function formatShortcutLabel(accel) {
  return window.TranslateShortcuts.formatShortcutForDisplay(accel, state.platform);
}

function normalizeShortcutValue(accel) {
  return window.TranslateShortcuts.normalizeShortcut(accel, state.platform);
}

function shortcutFromEvent(e) {
  return window.TranslateShortcuts.eventToShortcut(e, state.platform);
}

function matchesShortcut(e, accel) {
  return window.TranslateShortcuts.matchesShortcutEvent(e, accel, state.platform);
}

function updatePasteShortcutHint() {
  if (!el.btnPasteChat) return;
  const accel = state.settings?.shortcutPasteToChat || 'CommandOrControl+Shift+Enter';
  const label = formatShortcutLabel(accel);
  el.btnPasteChat.title = `Tempel langsung ke chat (${label})`;
}

function renderEnginePills() {
  if (el.btnAutoCopyMode) {
    el.btnAutoCopyMode.classList.toggle('active', Boolean(state.settings?.autoTranslateOnCopy));
  }

  el.aiOptionsBar.classList.remove('hidden');
  el.explainToggleWrap.classList.remove('hidden');
  updatePasteShortcutHint();
}

function renderLanguageControls() {
  const langs = state.settings?.languages || [];
  const prevSource = el.sourceLangSelect.value;
  const prevTarget = el.targetLangSelect.value;

  el.sourceLangSelect.innerHTML = '';
  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = 'Auto Detect';
  el.sourceLangSelect.appendChild(autoOpt);

  langs.forEach((lang) => {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = `${lang.name} (${lang.short || lang.code})`;
    el.sourceLangSelect.appendChild(opt);
  });

  el.targetLangSelect.innerHTML = '';
  const smartOpt = document.createElement('option');
  smartOpt.value = 'id-en-auto';
  smartOpt.textContent = 'Auto (ID ⇄ EN)';
  el.targetLangSelect.appendChild(smartOpt);

  langs.forEach((lang) => {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = `${lang.name} (${lang.short || lang.code})`;
    el.targetLangSelect.appendChild(opt);
  });

  if (prevSource && [...el.sourceLangSelect.options].some((o) => o.value === prevSource)) {
    el.sourceLangSelect.value = prevSource;
  }
  if (prevTarget && [...el.targetLangSelect.options].some((o) => o.value === prevTarget)) {
    el.targetLangSelect.value = prevTarget;
  }

  renderQuickTargetChips();
  updateSummaryPill();
}

function renderQuickTargetChips() {
  const langs = state.settings?.languages || [];
  const activeTarget = el.targetLangSelect.value;
  el.quickTargetChips.innerHTML = '';

  const chipItems = [{ code: 'id-en-auto', short: 'ID⇄EN', name: 'Auto Indo ↔ Inggris' }, ...langs];

  chipItems.forEach((lang) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lang-chip ${lang.code === activeTarget ? 'active' : ''}`;
    btn.textContent = lang.short || lang.name;
    btn.title = lang.code === 'id-en-auto' ? 'Auto deteksi Indo ↔ Inggris' : `Terjemahkan ke ${lang.name}`;
    btn.addEventListener('click', () => {
      el.targetLangSelect.value = lang.code;
      if (lang.code === 'id-en-auto') {
        el.sourceLangSelect.value = 'auto';
      }
      renderQuickTargetChips();
      updateSummaryPill();
      if (el.sourceInput.value.trim()) runTranslation();
    });
    el.quickTargetChips.appendChild(btn);
  });
}

function applyDefaultLanguages() {
  el.sourceInput.placeholder = 'Ketik atau paste teks... (Auto ID⇄EN)';
  if (state.settings) {
    el.sourceLangSelect.value = state.settings.defaultSource || 'auto';
    el.targetLangSelect.value = state.settings.defaultTarget || state.settings.defaultReadTarget || 'id-en-auto';
  }
  renderQuickTargetChips();
  updateSummaryPill();
  renderEnginePills();
}

function showError(message, showSettingsBtn = false) {
  if (!message) {
    el.errorBanner.classList.add('hidden');
    syncWindowSize();
    return;
  }
  el.errorText.textContent = message;
  el.btnErrorSettings.classList.toggle('hidden', !showSettingsBtn);
  el.errorBanner.classList.remove('hidden');
  syncWindowSize();
}

async function runTranslation({ saveHistory = true } = {}) {
  const text = el.sourceInput.value.trim();
  if (!text) return;

  const seq = ++state.requestSeq;
  showError('');
  state.isTranslating = true;
  el.btnTranslate.disabled = true;
  el.btnTranslate.textContent = '...';

  try {
    const res = await window.translateApi.translate({
      requestId: seq,
      text,
      sourceLang: el.sourceLangSelect.value,
      targetLang: el.targetLangSelect.value,
      tone: state.tone,
      explain: el.chkExplain.checked,
      engine: state.settings.engine,
      saveHistory,
    });

    // Ignore stale response if user kept typing
    if (seq !== state.requestSeq || res.aborted) return;

    if (!res.ok) {
      el.outputCard.classList.add('hidden');
      const needsKey = /API Key|Ollama/i.test(res.error || '');
      showError(res.error || 'Terjemahan gagal.', needsKey);
      return;
    }

    const { result, history } = res;
    state.history = history || state.history;
    state.lastTranslation = result.translation;
    state.lastResultMeta = {
      sourceText: text,
      translatedText: result.translation,
      sourceLang: result.detectedLanguage || el.sourceLangSelect.value || 'auto',
      targetLang: el.targetLangSelect.value,
      engine: result.engine,
      tone: state.tone,
      saved: saveHistory,
    };

    el.outputText.textContent = result.translation;
    const dirLabel = result.detectedLanguage
      ? result.targetLanguageUsed
        ? `${result.detectedLanguage} → ${result.targetLanguageUsed}`
        : result.detectedLanguage
      : '';
    el.detectedBadge.textContent = dirLabel
      ? `${result.engine.toUpperCase()} • ${dirLabel}`
      : result.engine.toUpperCase();

    if (result.explanation) {
      el.explanationBox.textContent = result.explanation;
      el.explanationBox.classList.remove('hidden');
    } else {
      el.explanationBox.classList.add('hidden');
    }

    el.outputCard.classList.remove('hidden');
    syncWindowSize();
  } finally {
    if (seq === state.requestSeq) {
      state.isTranslating = false;
      el.btnTranslate.disabled = false;
      el.btnTranslate.textContent = 'Translate';
    }
  }
}

function renderHistory() {
  el.historyList.innerHTML = '';
  if (!state.history || state.history.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-src';
    empty.textContent = 'Belum ada riwayat terjemahan.';
    el.historyList.appendChild(empty);
    return;
  }

  state.history.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'history-item';

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.textContent = `${(item.engine || '').toUpperCase()} • ${item.sourceLang} → ${item.targetLang}`;

    const src = document.createElement('div');
    src.className = 'history-src';
    src.textContent = item.sourceText;

    const dst = document.createElement('div');
    dst.className = 'history-dst';
    dst.textContent = item.translatedText;

    card.append(meta, src, dst);
    card.addEventListener('click', () => {
      el.sourceInput.value = item.sourceText;
      el.outputText.textContent = item.translatedText;
      el.detectedBadge.textContent = (item.engine || '').toUpperCase();
      el.explanationBox.classList.add('hidden');
      el.outputCard.classList.remove('hidden');
      state.lastTranslation = item.translatedText;
      state.lastResultMeta = {
        sourceText: item.sourceText,
        translatedText: item.translatedText,
        sourceLang: item.sourceLang || 'auto',
        targetLang: item.targetLang || 'id-en-auto',
        engine: item.engine || 'gemini',
        tone: item.tone || state.tone,
        saved: true,
      };
      switchView('translator');
    });

    el.historyList.appendChild(card);
  });
}

async function saveAllSettings(msg = 'Tersimpan') {
  const shortcutTranslate = (el.inpShortcutRead.dataset.accel || '').trim() || 'CommandOrControl+Shift+E';
  const shortcutPasteToChat = (el.inpShortcutPaste.dataset.accel || '').trim() || 'CommandOrControl+Shift+Enter';

  const res = await window.translateApi.saveSettings({
    geminiApiKey: el.inpGeminiKey.value.trim(),
    geminiModel: el.inpGeminiModel.value.trim() || 'gemini-flash-lite-latest',
    shortcutTranslate,
    shortcutPasteToChat,
    launchAtLogin: el.chkLaunchAtLogin.checked,
    autoTranslateOnType: el.chkAutoTranslateOnType.checked,
    autoTranslateOnCopy: el.chkAutoTranslateOnCopy.checked,
    openOnTrayHover: el.chkOpenOnTrayHover.checked,
    autoCopySelection: el.chkAutoCopySelection.checked,
    autoReadClipboard: el.chkAutoReadClipboard.checked,
    matchInputCasing: el.chkMatchInputCasing.checked,
    theme: el.selectTheme.value,
    languages: state.settings.languages,
  });

  state.settings = res.settings;
  applyTheme(state.settings.theme);
  renderEnginePills();
  renderLanguageControls();

  const optionRisk = window.TranslateShortcuts.hasMacOptionSymbolRisk(shortcutTranslate, state.platform);
  const warningText =
    res.shortcutWarnings && res.shortcutWarnings.length > 0
      ? res.shortcutWarnings[0]
      : optionRisk
        ? 'Tips macOS: Option+huruf tanpa Cmd/Ctrl bisa mengetik simbol jika diblokir sistem. Disarankan pakai Cmd+Shift+E.'
        : msg;

  el.settingsSavedMsg.textContent = warningText;

  clearTimeout(settingsMsgTimer);
  settingsMsgTimer = setTimeout(() => {
    el.settingsSavedMsg.textContent = '';
  }, optionRisk || (res.shortcutWarnings && res.shortcutWarnings.length > 0) ? 4500 : 1800);
}

function renderSettingsLanguageLists() {
  const active = state.settings.languages || [];
  el.activeLanguagesList.innerHTML = '';

  active.forEach((lang) => {
    const tag = document.createElement('span');
    tag.className = 'lang-tag';
    const label = document.createElement('span');
    label.textContent = `${lang.name} (${lang.code})`;
    tag.appendChild(label);

    if (active.length > 2) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        state.settings.languages = state.settings.languages.filter((l) => l.code !== lang.code);
        renderSettingsLanguageLists();
        saveAllSettings();
      });
      tag.appendChild(rmBtn);
    }
    el.activeLanguagesList.appendChild(tag);
  });

  const activeCodes = new Set(active.map((l) => l.code.toLowerCase()));
  el.selectCatalogLang.innerHTML = '';
  state.catalog
    .filter((c) => !activeCodes.has(c.code.toLowerCase()))
    .forEach((lang) => {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = `${lang.name} (${lang.nativeName})`;
      el.selectCatalogLang.appendChild(opt);
    });
}

function setShortcutFieldValue(inputEl, accel) {
  const normalized = normalizeShortcutValue(accel) || accel;
  inputEl.dataset.accel = normalized;
  inputEl.value = formatShortcutLabel(normalized);
}

function populateSettingsForm() {
  const s = state.settings;
  el.inpGeminiKey.value = s.geminiApiKey || '';
  el.inpGeminiModel.value = s.geminiModel || 'gemini-flash-lite-latest';
  setShortcutFieldValue(el.inpShortcutRead, s.shortcutTranslate || 'CommandOrControl+Shift+E');
  setShortcutFieldValue(el.inpShortcutPaste, s.shortcutPasteToChat || 'CommandOrControl+Shift+Enter');
  el.chkLaunchAtLogin.checked = s.launchAtLogin !== false;
  el.chkAutoTranslateOnType.checked = s.autoTranslateOnType !== false;
  el.chkAutoTranslateOnCopy.checked = Boolean(s.autoTranslateOnCopy);
  el.chkOpenOnTrayHover.checked = s.openOnTrayHover !== false;
  el.chkAutoCopySelection.checked = Boolean(s.autoCopySelection);
  el.chkAutoReadClipboard.checked = Boolean(s.autoReadClipboard);
  el.chkMatchInputCasing.checked = s.matchInputCasing !== false;
  el.selectTheme.value = s.theme || 'dark';
  el.settingsSavedMsg.textContent = '';
  renderSettingsLanguageLists();
}

function attachEvents() {
  // Hover or click on language summary pill reveals controls drawer
  const scheduleOpen = () => {
    clearTimeout(drawerHoverTimer);
    setDrawerOpen(true);
  };
  const scheduleClose = () => {
    clearTimeout(drawerHoverTimer);
    drawerHoverTimer = setTimeout(() => {
      if (!state.drawerPinnedOpen) {
        setDrawerOpen(false);
      }
    }, 240);
  };

  el.btnLangTrigger.addEventListener('mouseenter', scheduleOpen);
  el.btnLangTrigger.addEventListener('mouseleave', scheduleClose);
  el.controlsDrawer.addEventListener('mouseenter', scheduleOpen);
  el.controlsDrawer.addEventListener('mouseleave', scheduleClose);
  el.btnLangTrigger.addEventListener('click', () => {
    setDrawerOpen(!state.drawerPinnedOpen, { sticky: true });
  });

  el.btnAutoCopyMode.addEventListener('click', async () => {
    const next = !state.settings?.autoTranslateOnCopy;
    const res = await window.translateApi.saveSettings({ autoTranslateOnCopy: next });
    state.settings = res.settings;
    renderEnginePills();
  });

  el.btnPin.addEventListener('click', async () => {
    state.isPinned = await window.translateApi.setPinned(!state.isPinned);
    el.btnPin.classList.toggle('active', state.isPinned);
  });

  el.btnHistory.addEventListener('click', () => {
    renderHistory();
    switchView('history');
  });

  el.btnSettings.addEventListener('click', () => {
    populateSettingsForm();
    switchView('settings');
  });

  el.btnErrorSettings.addEventListener('click', () => {
    populateSettingsForm();
    switchView('settings');
  });

  el.btnClose.addEventListener('click', () => window.translateApi.hideWindow());
  el.btnBackFromHistory.addEventListener('click', () => switchView('translator'));
  el.btnBackFromSettings.addEventListener('click', () => switchView('translator'));

  el.sourceLangSelect.addEventListener('change', updateSummaryPill);
  el.targetLangSelect.addEventListener('change', () => {
    renderQuickTargetChips();
    updateSummaryPill();
    if (el.sourceInput.value.trim()) runTranslation();
  });

  el.btnSwapLang.addEventListener('click', () => {
    const src = el.sourceLangSelect.value;
    const dst = el.targetLangSelect.value;
    if (dst === 'id-en-auto') {
      el.sourceLangSelect.value = 'auto';
      el.targetLangSelect.value = 'id';
    } else if (src !== 'auto') {
      el.sourceLangSelect.value = dst;
      el.targetLangSelect.value = src;
    } else {
      el.sourceLangSelect.value = dst;
      el.targetLangSelect.value = 'id';
    }
    renderQuickTargetChips();
    updateSummaryPill();
    if (state.lastTranslation) {
      el.sourceInput.value = state.lastTranslation;
      runTranslation();
    }
  });

  el.tonePills.forEach((pill) => {
    pill.addEventListener('click', () => {
      state.tone = pill.dataset.tone;
      el.tonePills.forEach((p) => p.classList.toggle('active', p.dataset.tone === state.tone));
      if (el.sourceInput.value.trim()) runTranslation();
    });
  });

  el.btnPaste.addEventListener('click', async () => {
    const txt = await window.translateApi.readClipboard();
    if (txt) {
      el.sourceInput.value = txt;
      el.sourceInput.focus();
      runTranslation();
    }
  });

  el.btnClear.addEventListener('click', () => {
    clearTimeout(typeTranslateTimer);
    state.requestSeq++;
    window.translateApi.cancelTranslate();
    el.sourceInput.value = '';
    el.outputCard.classList.add('hidden');
    el.explanationBox.classList.add('hidden');
    state.lastTranslation = '';
    state.lastResultMeta = null;
    showError('');
    syncWindowSize();
    el.sourceInput.focus();
  });

  el.btnTranslate.addEventListener('click', () => {
    clearTimeout(typeTranslateTimer);
    runTranslation({ saveHistory: true });
  });

  el.sourceInput.addEventListener('input', () => {
    clearTimeout(typeTranslateTimer);
    const val = el.sourceInput.value.trim();

    if (!val) {
      state.requestSeq++;
      window.translateApi.cancelTranslate();
      el.outputCard.classList.add('hidden');
      el.explanationBox.classList.add('hidden');
      state.lastTranslation = '';
      state.lastResultMeta = null;
      showError('');
      syncWindowSize();
      return;
    }

    if (state.settings?.autoTranslateOnType === false) return;

    typeTranslateTimer = setTimeout(() => {
      runTranslation({ saveHistory: false });
    }, 400);
  });

  el.sourceInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const pasteAccel = state.settings?.shortcutPasteToChat || 'CommandOrControl+Shift+Enter';
    if (matchesShortcut(e, pasteAccel)) {
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(typeTranslateTimer);
      runTranslation({ saveHistory: true });
    }
  });

  const persistLiveHistoryIfNeeded = async () => {
    if (state.lastResultMeta && !state.lastResultMeta.saved) {
      state.lastResultMeta.saved = true;
      state.history = await window.translateApi.recordHistory(state.lastResultMeta);
    }
  };

  let isPastingToChat = false;

  const waitForModifiersRelease = (triggerEvent, timeoutMs = 1200) => {
    const startedAt = Date.now();
    if (!triggerEvent || state.platform !== 'linux') {
      return Promise.resolve({ reason: 'none', waitedMs: 0 });
    }
    const hasMod = triggerEvent.ctrlKey || triggerEvent.shiftKey || triggerEvent.altKey || triggerEvent.metaKey;
    if (!hasMod) {
      return Promise.resolve({ reason: 'no-mod', waitedMs: 0 });
    }

    return new Promise((resolve) => {
      let done = false;
      const finish = (reason) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener('keyup', onKeyUp, true);
        window.removeEventListener('blur', onBlur);
        resolve({ reason, waitedMs: Date.now() - startedAt });
      };
      const onBlur = () => finish('blur');
      const onKeyUp = (ev) => {
        const altHeld = ev.altKey && ev.key !== 'Alt';
        const ctrlHeld = ev.ctrlKey && ev.key !== 'Control';
        const shiftHeld = ev.shiftKey && ev.key !== 'Shift';
        const metaHeld = ev.metaKey && ev.key !== 'Meta';
        if (altHeld || ctrlHeld || shiftHeld || metaHeld) {
          ev.preventDefault();
          return;
        }
        ev.preventDefault();
        finish('keyup');
      };
      const timer = setTimeout(() => finish('timeout'), timeoutMs);
      window.addEventListener('keyup', onKeyUp, true);
      window.addEventListener('blur', onBlur);
    });
  };

  const pasteResultToChat = async (triggerEvent = null) => {
    if (isPastingToChat) return;
    isPastingToChat = true;
    // Register modifier keyup listener synchronously before any await so fast releases aren't missed
    const modReleasePromise = waitForModifiersRelease(triggerEvent, 1200);
    const origBtnText = el.btnPasteChat ? el.btnPasteChat.textContent : '';
    if (el.btnPasteChat && triggerEvent && state.platform === 'linux') {
      el.btnPasteChat.textContent = 'Menempel...';
    }
    try {
      const currentInput = el.sourceInput.value.trim();
      if (!currentInput) return;
      const isStale =
        !state.lastTranslation ||
        state.isTranslating ||
        !state.lastResultMeta ||
        state.lastResultMeta.sourceText !== currentInput;
      if (isStale) {
        clearTimeout(typeTranslateTimer);
        await runTranslation({ saveHistory: true });
      }
      if (!state.lastTranslation || state.lastResultMeta?.sourceText !== currentInput) return;
      await persistLiveHistoryIfNeeded();
      const modInfo = await modReleasePromise;
      const res = await window.translateApi.pasteText(state.lastTranslation, modInfo);
      if (res && res.warning) {
        showError(res.warning, false);
      }
    } finally {
      if (el.btnPasteChat && origBtnText) {
        el.btnPasteChat.textContent = origBtnText;
      }
      isPastingToChat = false;
    }
  };

  el.btnCopy.addEventListener('click', async () => {
    if (!state.lastTranslation) return;
    await window.translateApi.copyText(state.lastTranslation, false);
    persistLiveHistoryIfNeeded();
    const orig = el.btnCopy.textContent;
    el.btnCopy.textContent = 'Tersalin!';
    setTimeout(() => {
      el.btnCopy.textContent = orig;
    }, 1000);
  });

  el.btnCopyClose.addEventListener('click', async () => {
    if (!state.lastTranslation) return;
    await persistLiveHistoryIfNeeded();
    await window.translateApi.copyText(state.lastTranslation, true);
  });

  el.btnPasteChat.addEventListener('click', () => {
    pasteResultToChat();
  });

  el.btnClearHistory.addEventListener('click', async () => {
    state.history = await window.translateApi.clearHistory();
    renderHistory();
  });

  el.btnGetGeminiKey.addEventListener('click', () => {
    window.translateApi.openExternal('https://aistudio.google.com/apikey');
  });

  el.btnRestartApp.addEventListener('click', async () => {
    el.btnRestartApp.disabled = true;
    el.btnRestartApp.textContent = 'Merestart...';
    const ok = await window.translateApi.restartApp();
    if (!ok) {
      el.btnRestartApp.disabled = false;
      el.btnRestartApp.textContent = 'Restart App';
    }
  });

  el.btnAddCatalogLang.addEventListener('click', () => {
    const code = el.selectCatalogLang.value;
    const found = state.catalog.find((c) => c.code === code);
    if (!found) return;
    state.settings.languages.push({ ...found });
    renderSettingsLanguageLists();
    saveAllSettings();
  });

  el.btnAddCustomLang.addEventListener('click', () => {
    const name = el.inpCustomLangName.value.trim();
    const code = el.inpCustomLangCode.value.trim();
    const short = el.inpCustomLangShort.value.trim() || code.toUpperCase();
    if (!name || !code) return;

    if (!state.settings.languages.some((l) => l.code.toLowerCase() === code.toLowerCase())) {
      state.settings.languages.push({ name, nativeName: name, code, short });
      renderSettingsLanguageLists();
      saveAllSettings();
    }
    el.inpCustomLangName.value = '';
    el.inpCustomLangCode.value = '';
    el.inpCustomLangShort.value = '';
  });

  function bindShortcutRecorder(inputEl, resetBtn, defaultAccel) {
    const startRecording = () => {
      inputEl.classList.add('recording');
      inputEl.value = 'Tekan kombinasi tombol...';
    };

    const stopRecording = () => {
      inputEl.classList.remove('recording');
      setShortcutFieldValue(inputEl, inputEl.dataset.accel || defaultAccel);
    };

    inputEl.addEventListener('focus', startRecording);
    inputEl.addEventListener('blur', stopRecording);
    inputEl.addEventListener('keydown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        inputEl.blur();
        return;
      }

      const accel = shortcutFromEvent(e);
      if (!accel) return;

      setShortcutFieldValue(inputEl, accel);
      inputEl.classList.remove('recording');
      inputEl.blur();
      saveAllSettings();
    });

    resetBtn.addEventListener('click', () => {
      setShortcutFieldValue(inputEl, defaultAccel);
      saveAllSettings();
    });
  }

  bindShortcutRecorder(el.inpShortcutRead, el.btnResetShortcutRead, 'CommandOrControl+Shift+E');
  bindShortcutRecorder(el.inpShortcutPaste, el.btnResetShortcutPaste, 'CommandOrControl+Shift+Enter');

  [
    el.chkLaunchAtLogin,
    el.chkAutoTranslateOnType,
    el.chkAutoTranslateOnCopy,
    el.chkOpenOnTrayHover,
    el.chkAutoCopySelection,
    el.chkAutoReadClipboard,
    el.chkMatchInputCasing,
    el.selectTheme,
  ].forEach((ctrl) => {
    ctrl.addEventListener('change', () => saveAllSettings());
  });

  [el.inpGeminiKey, el.inpGeminiModel].forEach((inp) => {
    inp.addEventListener('input', () => {
      clearTimeout(settingsSaveTimer);
      settingsSaveTimer = setTimeout(() => saveAllSettings(), 450);
    });
    inp.addEventListener('change', () => {
      clearTimeout(settingsSaveTimer);
      saveAllSettings();
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (document.activeElement && document.activeElement.classList.contains('recording')) {
      return;
    }

    if (e.key === 'Escape') {
      window.translateApi.hideWindow();
      return;
    }

    if (state.currentView === 'translator') {
      const pasteAccel = state.settings?.shortcutPasteToChat || 'CommandOrControl+Shift+Enter';
      if (matchesShortcut(e, pasteAccel)) {
        e.preventDefault();
        pasteResultToChat(e);
      }
    }
  });
}

async function init() {
  const initial = await window.translateApi.getState();
  state.settings = initial.settings;
  state.history = initial.history;
  state.catalog = initial.catalog;
  state.platform = initial.platform;

  applyTheme(state.settings.theme);
  renderLanguageControls();
  applyDefaultLanguages();
  attachEvents();
  syncWindowSize();

  window.translateApi.onPopupOpened(({ text, autoTranslate, warning }) => {
    switchView('translator');
    setDrawerOpen(false, { sticky: true });
    applyDefaultLanguages();

    if (typeof text === 'string' && text.length > 0) {
      el.sourceInput.value = text;
      if (autoTranslate) {
        el.outputCard.classList.add('hidden');
        el.explanationBox.classList.add('hidden');
        state.lastTranslation = '';
        state.lastResultMeta = null;
        showError(warning || '');
      }
    } else {
      clearTimeout(typeTranslateTimer);
      state.requestSeq++;
      el.sourceInput.value = '';
      el.outputCard.classList.add('hidden');
      el.explanationBox.classList.add('hidden');
      state.lastTranslation = '';
      state.lastResultMeta = null;
      showError(warning || '');
    }

    syncWindowSize();
    el.sourceInput.focus();
    if (autoTranslate && el.sourceInput.value.trim()) {
      runTranslation();
    }
  });

  window.translateApi.onTranslateChunk(({ requestId, text }) => {
    if (requestId !== state.requestSeq || !state.isTranslating || typeof text !== 'string') return;
    el.outputText.textContent = text;
    if (el.outputCard.classList.contains('hidden')) {
      el.explanationBox.classList.add('hidden');
      el.detectedBadge.textContent = 'GEMINI';
      el.outputCard.classList.remove('hidden');
      syncWindowSize();
    }
  });

  window.translateApi.onOpenSettings(() => {
    populateSettingsForm();
    switchView('settings');
  });

  window.translateApi.onSettingsUpdated((updated) => {
    state.settings = updated;
    applyTheme(updated.theme);
    renderEnginePills();
    renderLanguageControls();
  });
}

init();
