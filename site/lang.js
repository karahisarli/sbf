'use strict';
// The address decides the language, nothing is stored: / is German, /en is English,
// /tr is the English page with the German questions and Turkish help beside the English.
const SITE=(()=>{
  const path=location.pathname.replace(/\/+$/,''),turkish=path==='/tr',lang=turkish||path==='/en'?'en':'de';
  return{lang,turkish,home:lang==='de'?'/':path,tx:(de,en)=>lang==='de'?de:en};
})();
document.documentElement.lang=SITE.lang;
