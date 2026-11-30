(() => {
  if (window.__translateWebLoaded) return;
  window.__translateWebLoaded = true;

  const EXT_PLATFORM = /mac/i.test(navigator.platform || navigator.userAgent) ? 'darwin' : 'win32';
  const DEFAULT_LANGS = [
    { code: 'id', short: 'ID' },
    { code: 'en', short: 'EN' },
    { code: 'zh-CN', short: '简中' },
    { code: 'zh-TW', short: '繁中' },
  ];

  let host = null;
  let shadow = null;
  let selectedText = '';
  let lastRect = null;
  let lastEditableEl = null;
  let lastEditableRange = null;
  let activeEditTarget = null;
  let currentCardState = null;

  let currentConfig = {
    targetLang: 'id-en-auto',
    autoTranslateOnSelect: false,
    shortcutTranslateInPage: 'Alt+Shift+Y',
    shortcutPasteToChat: 'CommandOrControl+Shift+Enter',
    languages: DEFAULT_LANGS,
  };

  function loadConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get(currentConfig, (res) => {
        currentConfig = { ...currentConfig, ...res };
        resolve(currentConfig);
      });
    });
  }

  loadConfig();
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [k, v] of Object.entries(changes)) {
        currentConfig[k] = v.newValue;
      }
    });
  }

  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return ['text', 'search', 'email', 'url', 'tel'].includes(t) && !el.readOnly && !el.disabled;
    }
    return Boolean(el.isContentEditable);
  }

  function findEditableAncestor(node) {
    let cur = node && node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur !== document.documentElement) {
      if (isEditableElement(cur)) {
        let top = cur;
        while (top.parentElement && top.parentElement.isContentEditable) {
          top = top.parentElement;
        }
        return top;
      }
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return null;
  }

  function getDeepActiveElement() {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  function snapshotEditableCaret(el) {
    if (!el || !isEditableElement(el)) return;
    if (host && host.contains(el)) return;
    lastEditableEl = el;
    if (el.isContentEditable) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (el.contains(range.commonAncestorContainer)) {
          lastEditableRange = range.cloneRange();
        }
      }
    }
  }

  function getElementRect(el) {
    const r = el.getBoundingClientRect();
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    };
  }

  function buildTargetForInput(el, mode, start, end) {
    return {
      element: el,
      kind: 'input',
      mode,
      start,
      end,
    };
  }

  function buildTargetForContentEditable(el, mode, range) {
    return {
      element: el,
      kind: 'contenteditable',
      mode,
      range: range ? range.cloneRange() : null,
    };
  }

  function captureSelectionContext() {
    const active = getDeepActiveElement();
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && isEditableElement(active)) {
      const start = active.selectionStart ?? 0;
      const end = active.selectionEnd ?? 0;
      if (end > start) {
        const text = active.value.slice(start, end).trim();
        if (text && text.length <= 3000) {
          return {
            text,
            rect: getElementRect(active),
            target: buildTargetForInput(active, 'selection', start, end),
          };
        }
      }
    }

    const sel = window.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (!text || text.length > 3000 || !sel || sel.rangeCount === 0) {
      return null;
    }

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    const editable = findEditableAncestor(range.commonAncestorContainer);
    let target = null;
    if (editable) {
      target = buildTargetForContentEditable(editable, 'selection', range);
    } else if (lastEditableEl && lastEditableEl.isConnected) {
      if (lastEditableEl.tagName === 'TEXTAREA' || lastEditableEl.tagName === 'INPUT') {
        target = buildTargetForInput(
          lastEditableEl,
          'caret',
          lastEditableEl.selectionStart ?? lastEditableEl.value.length,
          lastEditableEl.selectionEnd ?? lastEditableEl.value.length
        );
      } else {
        target = buildTargetForContentEditable(lastEditableEl, 'caret', lastEditableRange);
      }
    }

    return { text, rect, target };
  }

  function captureActiveEditableAll() {
    const active = getDeepActiveElement();
    const editable = findEditableAncestor(active) || (lastEditableEl && lastEditableEl.isConnected ? lastEditableEl : null);
    if (!editable) return null;

    if (editable.tagName === 'TEXTAREA' || editable.tagName === 'INPUT') {
      const text = (editable.value || '').trim();
      if (!text || text.length > 3000) return null;
      return {
        text,
        rect: getElementRect(editable),
        target: buildTargetForInput(editable, 'all', 0, editable.value.length),
      };
    }

    const text = (editable.innerText || editable.textContent || '').trim();
    if (!text || text.length > 3000) return null;
    return {
      text,
      rect: getElementRect(editable),
      target: buildTargetForContentEditable(editable, 'all', null),
    };
  }

  function insertIntoInputElement(el, start, end, text) {
    el.focus();
    const prevValue = el.value;
    const safeStart = Math.max(0, Math.min(start, prevValue.length));
    const safeEnd = Math.max(safeStart, Math.min(end, prevValue.length));
    el.setSelectionRange(safeStart, safeEnd);

    let applied = false;
    try {
      applied = document.execCommand('insertText', false, text);
    } catch {
      applied = false;
    }

    const expected = prevValue.slice(0, safeStart) + text + prevValue.slice(safeEnd);
    if (!applied || el.value !== expected) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(el, expected);
      } else {
        el.value = expected;
      }
      const nextCaret = safeStart + text.length;
      el.setSelectionRange(nextCaret, nextCaret);
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: text,
        })
      );
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function insertIntoContentEditable(el, mode, savedRange, text) {
    el.focus();
    const sel = window.getSelection();
    if (!sel) return false;

    const range = document.createRange();
    if (mode === 'all') {
      range.selectNodeContents(el);
    } else if (savedRange && el.contains(savedRange.commonAncestorContainer)) {
      range.setStart(savedRange.startContainer, savedRange.startOffset);
      range.setEnd(savedRange.endContainer, savedRange.endOffset);
    } else {
      range.selectNodeContents(el);
      range.collapse(false);
    }

    sel.removeAllRanges();
    sel.addRange(range);

    // Lexical (WhatsApp Web), Slate (Discord), Quill (Slack) handle synthetic paste events cleanly
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      const notCancelled = el.dispatchEvent(pasteEvent);
      if (!notCancelled) {
        return true;
      }
    } catch {
      // Fall through to execCommand
    }

    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, text);
    } catch {
      inserted = false;
    }

    if (!inserted) {
      range.deleteContents();
      const textNode = document.createTextNode(text);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: text,
        })
      );
    }
    return true;
  }

  function applyTranslationToTarget(target, translated) {
    if (!target || !target.element || !target.element.isConnected || !translated) return false;
    if (target.kind === 'input') {
      const el = target.element;
      const start = target.mode === 'all' ? 0 : target.mode === 'selection' ? target.start : el.selectionStart ?? el.value.length;
      const end = target.mode === 'all' ? el.value.length : target.mode === 'selection' ? target.end : el.selectionEnd ?? el.value.length;
      insertIntoInputElement(el, start, end, translated);
      return true;
    }
    return insertIntoContentEditable(target.element, target.mode, target.range, translated);
  }

  function ensureHost() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'translate-web-ext-host';
    host.style.position = 'fixed';
    host.style.zIndex = '2147483647';
    host.style.top = '0';
    host.style.left = '0';
    host.style.pointerEvents = 'none';
    document.documentElement.appendChild(host);

    shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', sans-serif; }
      .wrap { position: fixed; pointer-events: auto; z-index: 2147483647; }
      .trigger-btn {
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #6366f1;
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .trigger-btn:hover { background: #6366f1; color: #fff; }
      .card {
        width: 310px;
        max-width: calc(100vw - 20px);
        max-height: calc(100vh - 20px);
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 12px;
        padding: 9px 10px;
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
        display: flex;
        flex-direction: column;
        gap: 7px;
        font-size: 12.5px;
      }
      .top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .chips { display: flex; gap: 4px; flex-wrap: wrap; }
      .chip {
        border: 1px solid #334155;
        background: #1e293b;
        color: #94a3b8;
        border-radius: 999px;
        padding: 2px 7px;
        font-size: 10.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .chip.active { background: rgba(99, 102, 241, 0.25); color: #fff; border-color: #6366f1; }
      .close {
        border: none;
        background: transparent;
        color: #94a3b8;
        cursor: pointer;
        font-size: 13px;
        padding: 2px 5px;
      }
      .close:hover { color: #fff; }
      .result {
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 8px;
        font-size: 13px;
        line-height: 1.45;
        min-height: 36px;
        max-height: 180px;
        flex: 1 1 auto;
        overflow-y: auto;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .error { color: #fda4af; font-size: 12px; }
      .bottom {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .actions { display: flex; align-items: center; gap: 6px; }
      .copy-btn, .paste-btn {
        border-radius: 6px;
        padding: 4px 10px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .copy-btn {
        background: #6366f1;
        color: #fff;
        border: none;
      }
      .copy-btn.secondary {
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
      }
      .copy-btn:hover { background: #4f46e5; }
      .copy-btn.secondary:hover { border-color: #6366f1; background: #1e293b; }
      .paste-btn {
        background: #6366f1;
        color: #fff;
        border: none;
      }
      .paste-btn:hover { background: #4f46e5; }
      .copy-btn:disabled, .paste-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    `;
    shadow.appendChild(style);
  }

  function clearPopup() {
    currentCardState = null;
    if (!shadow) return;
    const existing = shadow.querySelector('.wrap');
    if (existing) existing.remove();
  }

  function positionWrap(wrap, rect) {
    const margin = 10;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const box = wrap.getBoundingClientRect();
    const width = box.width || 310;
    const height = box.height || 175;

    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
    const maxTop = Math.max(margin, vh - height - margin);

    let top = rect.bottom + gap;
    if (top + height > vh - margin) {
      const aboveTop = rect.top - height - gap;
      top = aboveTop >= margin ? aboveTop : maxTop;
    }
    top = Math.max(margin, Math.min(top, maxTop));

    wrap.style.left = `${left}px`;
    wrap.style.top = `${top}px`;
  }

  function renderTrigger(rect) {
    ensureHost();
    clearPopup();

    const wrap = document.createElement('div');
    wrap.className = 'wrap';

    const btn = document.createElement('button');
    btn.className = 'trigger-btn';
    btn.type = 'button';
    btn.textContent = '文 Translate';
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      renderTranslationCard(rect);
    });

    wrap.appendChild(btn);
    shadow.appendChild(wrap);
    positionWrap(wrap, rect);
  }

  function renderTranslationCard(rect) {
    ensureHost();
    clearPopup();

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.addEventListener('mousedown', (e) => e.stopPropagation());

    const card = document.createElement('div');
    card.className = 'card';

    const top = document.createElement('div');
    top.className = 'top';

    const langChips = document.createElement('div');
    langChips.className = 'chips';

    const langs = [{ code: 'id-en-auto', short: 'ID⇄EN' }, ...(currentConfig.languages || DEFAULT_LANGS)];
    langs.forEach((lang) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip ${lang.code === currentConfig.targetLang ? 'active' : ''}`;
      chip.textContent = lang.short || lang.code;
      chip.addEventListener('click', () => {
        currentConfig.targetLang = lang.code;
        chrome.storage.local.set({ targetLang: lang.code });
        renderTranslationCard(rect);
      });
      langChips.appendChild(chip);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', clearPopup);

    top.append(langChips, closeBtn);

    const resultBox = document.createElement('div');
    resultBox.className = 'result';
    resultBox.textContent = 'Menerjemahkan...';

    const bottom = document.createElement('div');
    bottom.className = 'bottom';

    const label = document.createElement('span');
    label.style.fontSize = '10.5px';
    label.style.color = '#94a3b8';
    label.textContent = 'Gemini AI';

    const actions = document.createElement('div');
    actions.className = 'actions';

    const hasEditableTarget = Boolean(activeEditTarget && activeEditTarget.element && activeEditTarget.element.isConnected);
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = hasEditableTarget ? 'copy-btn secondary' : 'copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.disabled = true;
    actions.appendChild(copyBtn);

    let pasteBtn = null;
    if (hasEditableTarget) {
      pasteBtn = document.createElement('button');
      pasteBtn.type = 'button';
      pasteBtn.className = 'paste-btn';
      pasteBtn.textContent = activeEditTarget.mode === 'caret' ? 'Tempel ke Chat' : 'Tempel';
      const pasteHint = window.TranslateShortcuts
        ? window.TranslateShortcuts.formatShortcutForDisplay(
            currentConfig.shortcutPasteToChat || 'CommandOrControl+Shift+Enter',
            EXT_PLATFORM
          )
        : 'Cmd/Ctrl+Shift+Enter';
      pasteBtn.title = `Tempel ke kolom chat (${pasteHint})`;
      pasteBtn.disabled = true;
      actions.appendChild(pasteBtn);
    }

    bottom.append(label, actions);
    card.append(top, resultBox, bottom);
    wrap.appendChild(card);
    shadow.appendChild(wrap);
    positionWrap(wrap, rect);

    currentCardState = {
      wrap,
      translated: '',
      target: activeEditTarget,
    };

    chrome.runtime.sendMessage(
      {
        type: 'MOON_TRANSLATE',
        text: selectedText,
        targetLang: currentConfig.targetLang,
      },
      (res) => {
        if (!wrap.isConnected) return;
        if (!res || !res.ok) {
          resultBox.innerHTML = '';
          const err = document.createElement('div');
          err.className = 'error';
          err.textContent = res?.error || 'Gagal terhubung ke background translator.';
          resultBox.appendChild(err);
          positionWrap(wrap, rect);
          return;
        }
        const translated = res.result.translation;
        if (currentCardState && currentCardState.wrap === wrap) {
          currentCardState.translated = translated;
        }
        resultBox.textContent = translated;
        positionWrap(wrap, rect);

        copyBtn.disabled = false;
        copyBtn.onclick = async () => {
          await navigator.clipboard.writeText(translated);
          copyBtn.textContent = 'Tersalin!';
          setTimeout(() => {
            copyBtn.textContent = 'Copy';
          }, 1000);
        };

        if (pasteBtn) {
          pasteBtn.disabled = false;
          pasteBtn.onclick = () => {
            if (applyTranslationToTarget(activeEditTarget, translated)) {
              clearPopup();
            }
          };
        }
      }
    );
  }

  document.addEventListener('focusin', (e) => {
    if (host && e.composedPath().includes(host)) return;
    const editable = findEditableAncestor(e.target);
    if (editable) snapshotEditableCaret(editable);
  }, true);

  document.addEventListener('keyup', (e) => {
    if (host && e.composedPath().includes(host)) return;
    const editable = findEditableAncestor(getDeepActiveElement());
    if (editable) snapshotEditableCaret(editable);
  }, true);

  document.addEventListener('mouseup', (e) => {
    if (host && e.composedPath().includes(host)) return;
    const editable = findEditableAncestor(e.target);
    if (editable) snapshotEditableCaret(editable);

    setTimeout(async () => {
      const ctx = captureSelectionContext();
      if (!ctx) return;

      selectedText = ctx.text;
      lastRect = ctx.rect;
      activeEditTarget = ctx.target;
      await loadConfig();

      if (currentConfig.autoTranslateOnSelect) {
        renderTranslationCard(lastRect);
      } else {
        renderTrigger(lastRect);
      }
    }, 20);
  });

  document.addEventListener('mousedown', (e) => {
    if (host && e.composedPath().includes(host)) return;
    clearPopup();
  });

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        clearPopup();
        return;
      }

      if (!window.TranslateShortcuts) return;

      const pasteShortcut = currentConfig.shortcutPasteToChat || 'CommandOrControl+Shift+Enter';
      if (
        currentCardState &&
        currentCardState.wrap.isConnected &&
        currentCardState.translated &&
        currentCardState.target &&
        window.TranslateShortcuts.matchesShortcutEvent(e, pasteShortcut, EXT_PLATFORM)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (applyTranslationToTarget(currentCardState.target, currentCardState.translated)) {
          clearPopup();
        }
        return;
      }

      const translateShortcut = currentConfig.shortcutTranslateInPage || 'Alt+Shift+Y';
      if (window.TranslateShortcuts.matchesShortcutEvent(e, translateShortcut, EXT_PLATFORM)) {
        const ctx = captureSelectionContext() || captureActiveEditableAll();
        if (!ctx) return;
        e.preventDefault();
        e.stopPropagation();
        selectedText = ctx.text;
        lastRect = ctx.rect;
        activeEditTarget = ctx.target;
        renderTranslationCard(lastRect);
      }
    },
    true
  );
})();
