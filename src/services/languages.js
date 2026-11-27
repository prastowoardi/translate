const CORE_LANGUAGES = [
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', short: 'ID' },
  { code: 'en', name: 'English', nativeName: 'English', short: 'EN' },
  { code: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '中文 (简体)', short: '简中' },
  { code: 'zh-TW', name: 'Chinese (Traditional)', nativeName: '中文 (繁體)', short: '繁中' },
];

const EXTRA_LANGUAGE_CATALOG = [
  { code: 'ja', name: 'Japanese', nativeName: '日本語', short: 'JP' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', short: 'KR' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu', short: 'MS' },
  { code: 'jv', name: 'Javanese', nativeName: 'Basa Jawa', short: 'JV' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', short: 'AR' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', short: 'TH' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', short: 'VI' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', short: 'ES' },
  { code: 'fr', name: 'French', nativeName: 'Français', short: 'FR' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', short: 'DE' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', short: 'PT' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', short: 'RU' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', short: 'HI' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', short: 'NL' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', short: 'IT' },
  { code: 'tl', name: 'Tagalog', nativeName: 'Filipino', short: 'TL' },
];

function getDefaultLanguages() {
  return CORE_LANGUAGES.map((lang) => ({ ...lang }));
}

function getLanguageName(code, languages = []) {
  if (!code || code === 'auto') return 'Auto-detected language';
  const all = [...languages, ...CORE_LANGUAGES, ...EXTRA_LANGUAGE_CATALOG];
  const found = all.find((l) => l.code.toLowerCase() === code.toLowerCase());
  return found ? found.name : code;
}

module.exports = {
  CORE_LANGUAGES,
  EXTRA_LANGUAGE_CATALOG,
  getDefaultLanguages,
  getLanguageName,
};
