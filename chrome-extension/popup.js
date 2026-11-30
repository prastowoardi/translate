const EXT_PLATFORM = /mac/i.test(navigator.platform || navigator.userAgent) ? 'darwin' : 'win32';
const DEFAULT_TRANSLATE_SHORTCUT = 'Alt+Shift+Y';
const DEFAULT_PASTE_SHORTCUT = 'CommandOrControl+Shift+Enter';

const fields = {
  targetLang: document.getElementById('targetLang'),
  geminiApiKey: document.getElementById('geminiApiKey'),
  autoTranslateOnSelect: document.getElementById('autoTranslateOnSelect'),
  shortcutTranslateInPage: document.getElementById('shortcutTranslateInPage'),
  resetTranslateShortcut: document.getElementById('resetTranslateShortcut'),
  shortcutPasteToChat: document.getElementById('shortcutPasteToChat'),
  resetPasteShortcut: document.getElementById('resetPasteShortcut'),
  saveBtn: document.getElementById('saveBtn'),
  msg: document.getElementById('msg'),
};

function setShortcutField(inputEl, accel) {
  const normalized = TranslateShortcuts.normalizeShortcut(accel, EXT_PLATFORM) || accel;
  inputEl.dataset.accel = normalized;
  inputEl.value = TranslateShortcuts.formatShortcutForDisplay(normalized, EXT_PLATFORM);
}

function bindShortcutRecorder(inputEl, resetBtn, defaultAccel) {
  inputEl.addEventListener('focus', () => {
    inputEl.classList.add('recording');
    inputEl.value = 'Tekan kombinasi tombol...';
  });

  inputEl.addEventListener('blur', () => {
    inputEl.classList.remove('recording');
    setShortcutField(inputEl, inputEl.dataset.accel || defaultAccel);
  });

  inputEl.addEventListener('keydown', (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') {
      inputEl.blur();
      return;
    }

    const accel = TranslateShortcuts.eventToShortcut(e, EXT_PLATFORM);
    if (!accel) return;

    setShortcutField(inputEl, accel);
    inputEl.classList.remove('recording');
    inputEl.blur();
  });

  resetBtn.addEventListener('click', () => {
    setShortcutField(inputEl, defaultAccel);
  });
}

bindShortcutRecorder(fields.shortcutTranslateInPage, fields.resetTranslateShortcut, DEFAULT_TRANSLATE_SHORTCUT);
bindShortcutRecorder(fields.shortcutPasteToChat, fields.resetPasteShortcut, DEFAULT_PASTE_SHORTCUT);

chrome.storage.local.get(
  {
    targetLang: 'id-en-auto',
    geminiApiKey: '',
    autoTranslateOnSelect: false,
    shortcutTranslateInPage: DEFAULT_TRANSLATE_SHORTCUT,
    shortcutPasteToChat: DEFAULT_PASTE_SHORTCUT,
  },
  (res) => {
    fields.targetLang.value = res.targetLang;
    fields.geminiApiKey.value = res.geminiApiKey;
    fields.autoTranslateOnSelect.checked = Boolean(res.autoTranslateOnSelect);
    setShortcutField(fields.shortcutTranslateInPage, res.shortcutTranslateInPage || DEFAULT_TRANSLATE_SHORTCUT);
    setShortcutField(fields.shortcutPasteToChat, res.shortcutPasteToChat || DEFAULT_PASTE_SHORTCUT);
  }
);

fields.saveBtn.addEventListener('click', () => {
  chrome.storage.local.set(
    {
      targetLang: fields.targetLang.value,
      geminiApiKey: fields.geminiApiKey.value.trim(),
      autoTranslateOnSelect: fields.autoTranslateOnSelect.checked,
      shortcutTranslateInPage: fields.shortcutTranslateInPage.dataset.accel || DEFAULT_TRANSLATE_SHORTCUT,
      shortcutPasteToChat: fields.shortcutPasteToChat.dataset.accel || DEFAULT_PASTE_SHORTCUT,
    },
    () => {
      fields.msg.textContent = 'Tersimpan!';
      setTimeout(() => {
        fields.msg.textContent = '';
      }, 1500);
    }
  );
});
