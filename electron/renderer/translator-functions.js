// ═══════════════════════════════════════
//  STATE
// ═══════════════════════════════════════
const S = {
  engine: 'google_translate',
  langPair: 'fr|ru',
  blocks: [],
  bookMeta: {},
  fb2Doc: null,
  epubData: null,
  glossary: [],
  googlePaKey: null,
  geminiKey: null,
  customUrl: null,
  customKey: null,
  customModel: null
};

// ═══════════════════════════════════════
//  ENGINE SELECT
// ═══════════════════════════════════════
function selEng(e) {
  S.engine = e;
  document.querySelectorAll('.eng-card').forEach(c => c.classList.remove('sel'));
  document.getElementById('eng-' + e).classList.add('sel');
  const geminiSettings = document.getElementById('geminiSettings');
  const customSettings = document.getElementById('customSettings');
  if (geminiSettings) geminiSettings.style.display = (e === 'gemini') ? 'block' : 'none';
  if (customSettings) customSettings.style.display = (e === 'custom') ? 'block' : 'none';
}

const LANG_NAMES = {
  ru: 'Russian', en: 'English', fr: 'French', de: 'German',
  es: 'Spanish', it: 'Italian', zh: 'Chinese', ja: 'Japanese',
  uk: 'Ukrainian', auto: 'Auto'
};
