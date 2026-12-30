/* Hedef diller. Yeni dil eklemek için buraya bir satır yaz:
   label: menüdeki ad, to: düğme yazısı, name: Gemini'ye söylenen İngilizce ad.
   register: hitap örneği, sfx: ses efekti örneği, casing: büyük harf notu.
   script: Latin dışı yazı (özel adlar bu yazıyla yazılır), noCase: büyük/küçük harf ayrımı yok.
   Satır kırma ve yazı tipi ayarı src/content/geometry.js içindeki LANG_RULES'tadır. */
export const DEFAULT_LANG = 'tr';

export const LANGUAGES = {
  tr: { label: 'Türkçe', to: 'Türkçeye', name: 'Turkish', register: '"sen" or "siz"', sfx: 'BAM → GÜM, THUD → KÜT', casing: ' with correct Turkish casing (i→İ, ı→I)', keepName: ' (MICHAEL, not MİCHAEL)' },
  de: { label: 'Almanca', to: 'Almancaya', name: 'German', register: '"du" or "Sie"' },
  ar: { label: 'Arapça', to: 'Arapçaya', name: 'Arabic', script: 'Arabic', noCase: true },
  az: { label: 'Azerbaycanca', to: 'Azerbaycancaya', name: 'Azerbaijani', register: '"sən" or "siz"', casing: ' with correct Azerbaijani casing (i→İ, ı→I)' },
  zh: { label: 'Çince (Basitleştirilmiş)', to: 'Çinceye', name: 'Simplified Chinese', register: '"你" or "您"', script: 'Chinese', noCase: true },
  id: { label: 'Endonezce', to: 'Endonezceye', name: 'Indonesian', register: '"kamu" or "Anda"' },
  fr: { label: 'Fransızca', to: 'Fransızcaya', name: 'French', register: '"tu" or "vous"' },
  nl: { label: 'Felemenkçe', to: 'Felemenkçeye', name: 'Dutch', register: '"jij" or "u"' },
  es: { label: 'İspanyolca', to: 'İspanyolcaya', name: 'Spanish', register: '"tú" or "usted"' },
  it: { label: 'İtalyanca', to: 'İtalyancaya', name: 'Italian', register: '"tu" or "Lei"' },
  ja: { label: 'Japonca', to: 'Japoncaya', name: 'Japanese', script: 'Japanese', noCase: true },
  ko: { label: 'Korece', to: 'Koreceye', name: 'Korean', script: 'Korean', noCase: true },
  pl: { label: 'Lehçe', to: 'Lehçeye', name: 'Polish', register: '"ty" or "Pan/Pani"' },
  pt: { label: 'Portekizce (Brezilya)', to: 'Portekizceye', name: 'Brazilian Portuguese', register: '"você" or "senhor/senhora"' },
  ru: { label: 'Rusça', to: 'Rusçaya', name: 'Russian', register: '"ты" or "вы"', script: 'Cyrillic' },
  uk: { label: 'Ukraynaca', to: 'Ukraynacaya', name: 'Ukrainian', register: '"ти" or "ви"', script: 'Cyrillic' },
  vi: { label: 'Vietnamca', to: 'Vietnamcaya', name: 'Vietnamese' },
};

export const validLang = (id) => (Object.hasOwn(LANGUAGES, id ?? '') ? id : DEFAULT_LANG);
