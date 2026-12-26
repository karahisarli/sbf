// The address decides the language, nothing is stored: /sim is German, /en/sim English, /tr/sim English with Turkish help.
const first = location.pathname.split('/')[1];
export const turkish = first === 'tr';
export const lang = turkish || first === 'en' ? 'en' : 'de';
export const home = turkish ? '/tr' : lang === 'en' ? '/en' : '/';
export const tx = (de, en) => lang === 'de' ? de : en;
/** Text of a data object {de, en, tr}. */
export const say = o => o ? o[lang] : '';
