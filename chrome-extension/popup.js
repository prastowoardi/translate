const fields = {
  targetLang: document.getElementById('targetLang'),
  geminiApiKey: document.getElementById('geminiApiKey'),
  autoTranslateOnSelect: document.getElementById('autoTranslateOnSelect'),
  saveBtn: document.getElementById('saveBtn'),
  msg: document.getElementById('msg'),
};

chrome.storage.local.get(
  {
    targetLang: 'id-en-auto',
    geminiApiKey: '',
    autoTranslateOnSelect: false,
  },
  (res) => {
    fields.targetLang.value = res.targetLang;
    fields.geminiApiKey.value = res.geminiApiKey;
    fields.autoTranslateOnSelect.checked = Boolean(res.autoTranslateOnSelect);
  }
);

fields.saveBtn.addEventListener('click', () => {
  chrome.storage.local.set(
    {
      targetLang: fields.targetLang.value,
      geminiApiKey: fields.geminiApiKey.value.trim(),
      autoTranslateOnSelect: fields.autoTranslateOnSelect.checked,
    },
    () => {
      fields.msg.textContent = 'Tersimpan!';
      setTimeout(() => {
        fields.msg.textContent = '';
      }, 1500);
    }
  );
});
