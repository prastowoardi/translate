(() => {
  if (window.__translateWebLoaded) return;
  window.__translateWebLoaded = true;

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
  let currentConfig = {
    targetLang: 'id-en-auto',
    autoTranslateOnSelect: false,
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
      .copy-btn {
        background: #6366f1;
        color: #fff;
        border: none;
        border-radius: 6px;
        padding: 4px 10px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .copy-btn:hover { background: #4f46e5; }
    `;
    shadow.appendChild(style);
  }

  function clearPopup() {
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
    btn.addEventListener('mousedown', (e) => e.stopPropagation());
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

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.disabled = true;

    bottom.append(label, copyBtn);
    card.append(top, resultBox, bottom);
    wrap.appendChild(card);
    shadow.appendChild(wrap);
    positionWrap(wrap, rect);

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
      }
    );
  }

  document.addEventListener('mouseup', async (e) => {
    if (host && e.composedPath().includes(host)) return;

    setTimeout(async () => {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : '';
      if (!text || text.length > 3000 || sel.rangeCount === 0) {
        return;
      }

      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      selectedText = text;
      lastRect = rect;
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') clearPopup();
  });
})();
