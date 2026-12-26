'use strict';
{
const $=(s,e=document)=>e.querySelector(s), app=$('#app');
// All text goes in through textContent, never as HTML.
const el=(tag,props={},...kids)=>{const e=document.createElement(tag);for(const[k,v]of Object.entries(props)){if(k==='class')e.className=v;else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);else if(v===true)e.setAttribute(k,'');else if(v!==false&&v!=null)e.setAttribute(k,v)}e.append(...kids.flat().filter(x=>x!=null&&x!==false));return e};
const {tx,turkish:TR}=SITE;
const CAT={basis:tx('Basisfragen','Basic questions'),see:'SBF See',binnen:'SBF Binnen',segeln:tx('SBF Binnen, Segeln','SBF Binnen, sailing')};
const FILTER={all:[tx('Alle','All'),['basis','see','binnen','segeln']],see:['SBF See',['basis','see']],binnen:['SBF Binnen',['basis','binnen']],segeln:[tx('Segeln','Sailing'),['segeln']]};
let Q,T,H,E={},test=null;   // E: English questions, only loaded at /en
const ui={de:SITE.lang==='de',en:SITE.lang==='en',tr:TR,filter:'all',think:false,find:''};   // kept in memory only
const inSet=id=>FILTER[ui.filter][1].includes(Q.get(id).cat);
const title=t=>TR||ui.de?t.de:t.en, under=t=>TR?[ui.en&&t.en,ui.tr&&t.tr].filter(Boolean).join(' · ')||t.en:'';   // topic name, and the line below it
const Qt=id=>E[id]||Q.get(id), QL=()=>SITE.lang==='en'&&!TR?'en':'de';   // question in the language of the page
const num=q=>`${CAT[q.cat]}, ${tx('amtliche Nr.','official no.')} ${q.n}`;
const TRY={id:'try',de:'Ausprobieren',en:'Learn by doing',tr:'Yaparak öğren',q:Play.ids};   // every question with an exercise from play.js
const topicIds=t=>t.q.filter(inSet);
const plain=s=>s.map(x=>typeof x==='string'?x:'').join(' ').replace(/\s+/g,' ').trim();
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const inline=(seg,first)=>seg.map(x=>typeof x==='string'?x:el('span',{class:'in'},el('img',{src:'/'+x.img,alt:tx('Tonsignal','Signal')})));
function question(seg,lang=QL()){ // pictures after the text go below it, pictures inside a sentence stay in it
  let cut=seg.length;while(cut&&typeof seg[cut-1]!=='string')cut--;
  const pics=seg.slice(cut);
  return[el('h2',{lang},inline(seg.slice(0,cut))),pics.length?el('div',{class:'pic'},pics.map((p,i)=>el('span',{},el('img',{src:'/'+p.img,alt:tx(`Bild ${i+1} zu dieser Frage`,`Picture ${i+1} for this question`)})))):null];
}
const option=(seg,letter,cls,tag,lang=QL())=>el('div',{class:'opt '+(cls||'')},el('i',{},letter),el('span',{lang},inline(seg),tag?el('span',{class:'tag',lang:SITE.lang},tag):null));
function help(id){
  const h=H[id];if(!h||!(ui.de||ui.en||ui.tr))return null;
  if(!TR)return el('div',{class:'why'},el('div',{},el('h3',{},tx('Kurz erklärt','In short')),el('p',{},h[ui.de?2:0])));
  return el('div',{class:'why'},ui.en?el('div',{},el('h3',{},'In English'),el('p',{},h[0])):null,ui.tr?el('div',{lang:'tr'},el('h3',{},'Türkçe'),el('p',{},h[1])):null);
}
function head(q,label){
  return el('div',{class:'q'},el('p',{class:'n'},el('span',{},label)),question(q.q));
}
// the exam is in German, so its wording stays one tap away on the English page
const german=id=>{const q=Q.get(id);return E[id]?el('details',{},el('summary',{},'Show the German exam text'),el('div',{class:'orig',lang:'de'},el('p',{},inline(q.q.filter((x,i)=>typeof x==='string'||q.q.slice(i).some(y=>typeof y==='string')))),option(q.a[0],'✓','ok','Right answer','de'))):null};
function wrongs(q){return el('details',{},el('summary',{},tx('Falsche Antworten zeigen','Show the wrong answers')),el('ul',{class:'opts'},q.a.slice(1).map(a=>el('li',{},option(a,'✕')))))}

function home(){
  const filters=el('div',{class:'row chips',role:'group','aria-label':tx('Führerschein','Licence')},Object.entries(FILTER).map(([k,[n]])=>el('button',{'aria-pressed':String(ui.filter===k),onclick:()=>{ui.filter=k;for(const b of filters.children)b.setAttribute('aria-pressed',String(b.textContent===n));list()}},n)));
  const out=el('div'),search=el('input',{type:'search',id:'find',placeholder:tx('Vorstag, Halse, Tonne…',TR?'Vorstag, Halse, Tonne…':'forestay, gybe, buoy…'),value:ui.find,oninput:e=>{ui.find=e.target.value;list()}});
  function list(){
    const f=ui.find.trim().toLocaleLowerCase(SITE.lang);out.replaceChildren();
    if(f.length>1){
      const hit=[];for(const t of T)for(const id of topicIds(t)){const q=Q.get(id),e=E[id],h=H[id]||[];if([plain(q.q),plain(q.a[0]),e?plain(e.q):'',e?plain(e.a[0]):'',ui.de?h[2]:h[0],TR?h[1]:''].some(s=>s&&s.toLocaleLowerCase(SITE.lang).includes(f)))hit.push([t,id])}
      out.append(el('section',{class:'group'},el('h2',{},hit.length?tx(`${hit.length} ${hit.length>1?'Fragen':'Frage'} gefunden`,`${hit.length} question${hit.length>1?'s':''} found`):tx('Nichts gefunden. Versuche ein anderes Wort.','Nothing found. Try another word.')),el('ul',{class:'topics'},hit.slice(0,60).map(([t,id])=>el('li',{},el('a',{href:`#/learn/${t.id}/${id}`},el('strong',{lang:QL()},plain(Qt(id).q)),el('small',{},title(t))))))));
      if(hit.length>60)out.append(el('p',{},tx('Das sind die ersten 60.','Showing the first 60.')));
      return;
    }
    const tries=topicIds(TRY).length;
    if(tries)out.append(el('a',{class:'try',href:'#/learn/try'},el('span',{},el('strong',{},title(TRY)),TR?el('small',{},under(TRY)):null,el('span',{},tx('Tippe an, wer ausweicht, schalte die Lichter ein und dreh das Boot im Wind.','Tap the boat that gives way, switch on the lights, turn the boat in the wind.'))),el('b',{'aria-label':tries+tx(' Fragen',' questions')},String(tries))));
    out.append(el('a',{class:'try',href:'#/boat'},el('span',{},el('strong',{},TR?'Die Teile des Bootes':tx('Die Teile des Bootes','Parts of the boat')),TR?el('small',{},[ui.en&&'Parts of the boat',ui.tr&&'Teknenin parçaları'].filter(Boolean).join(' · ')||'Parts of the boat'):null,el('span',{},tx('Dreh ein Boot in 3D, zoom heran und tippe Segel, Leinen und Beschläge an, um ihre Namen zu sehen.','Turn a boat in 3D, zoom in, and tap sails, lines and fittings to see their names.'))),el('b',{},'3D')));
    for(const g of new Set(T.map(t=>t.group))){
      const ts=T.filter(t=>t.group===g&&topicIds(t).length);if(!ts.length)continue;
      out.append(el('section',{class:'group'},el('h2',{},tx(g,ts[0].groupEn)),el('ul',{class:'topics'},ts.map(t=>el('li',{},el('a',{href:`#/learn/${t.id}`},el('strong',{},title(t)),TR?el('small',{},under(t)):null,el('b',{'aria-label':topicIds(t).length+tx(' Fragen',' questions')},String(topicIds(t).length))))))));
    }
  }
  list();
  app.replaceChildren(chart(),el('div',{class:'wrap'},el('div',{class:'tools'},el('div',{},el('label',{for:'find'},tx('Wort suchen','Find a word')),search),filters),out));
}
function chart(){
  const h=el('section',{class:'hero'});
  h.innerHTML=`<svg viewBox="0 0 1200 420" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
<path d="M560-20C500 90 640 150 610 250S700 400 660 450H1240V-20Z" fill="var(--deep)"/>
<path d="M930-20c-30 60 40 110 100 120s90 70 200 60V-20Z" fill="var(--shoal)"/><path d="M1000-20c0 40 50 70 100 74s70 40 140 34V-20Z" fill="var(--land)" stroke="var(--ink)" stroke-width="2"/>
<path d="M840 450c10-70 90-110 180-100s130-50 220-40v140Z" fill="var(--shoal)"/><path d="M930 450c10-40 70-64 140-56s100-30 170-26v82Z" fill="var(--land)" stroke="var(--ink)" stroke-width="2"/>
<g fill="none" stroke="var(--line)" stroke-width="1.5"><path d="M700-20c-50 110 60 170 40 260s40 140 20 210"/></g>
<g fill="var(--soft)" font-family="Barlow,sans-serif" font-size="17"><text x="700" y="80">24</text><text x="800" y="150">18</text><text x="690" y="330">31</text><text x="790" y="300">22</text><text x="1010" y="280">12</text><text x="960" y="150">9</text><text x="1150" y="230">11</text></g>
<path d="M700 390 905 215 1130 190" fill="none" stroke="var(--mag)" stroke-width="2.5" stroke-dasharray="12 8"/>
<g stroke="var(--ink)" stroke-width="2"><path d="m1068 142 11-24 11 24Z" fill="#1f9a55"/><path d="M1066 142h26l4 9h-34Z" fill="#1f9a55"/><rect x="1070" y="234" width="20" height="24" fill="#d6312b"/><path d="M1062 258h36l-4 9h-28Z" fill="#d6312b"/></g>
<g class="boat"><g transform="translate(872 232) rotate(52)"><path d="M0-62C22-30 24 14 15 46H-15C-24 14-22-30 0-62Z" fill="#fff" stroke="#12313f" stroke-width="2.5"/><path d="M0-34C11-16 12 8 9 32H-9C-12 8-11-16 0-34Z" fill="#e3b96f"/><path d="M0-22Q26 8 24 48" fill="none" stroke="#a3126e" stroke-width="7" stroke-linecap="round"/><path d="M0-60Q17-40 13-18" fill="none" stroke="#a3126e" stroke-width="5" stroke-linecap="round"/><circle cy="-22" r="4" fill="#12313f"/></g></g>
<g transform="translate(760 70) rotate(-38)" fill="var(--mag)"><path d="M-5-34H5V14H16L0 40-16 14H-5Z"/></g><text x="792" y="66" fill="var(--mag)" font-family="Barlow,sans-serif" font-weight="600" font-size="18">Wind</text></svg>`;
  h.append(el('div',{class:'wrap'},el('h1',{},tx('Die SBF-Theorie in deinem Tempo lernen','Learn the SBF theory at your own pace')),el('p',{},tx(`${Q.size} amtliche Fragen für SBF See und SBF Binnen, mit Antwort und kurzer Erklärung. Ohne Uhr, ohne Konto.`,`${Q.size} official questions for SBF See and SBF Binnen, with the answer and a short explanation. No clock, no account.`)),el('div',{class:'row'},el('a',{class:'btn main',href:'#/learn/wind'},tx('Mit Wind und Kursen beginnen','Start with wind and courses')),el('a',{class:'btn',href:'#/boat'},tx('Boote in 3D','Boats in 3D')),el('a',{class:'btn',href:'#/test'},tx('Teste mich','Test me')))));
  return h;
}

function learn(tid,id){
  const t=tid==='try'?TRY:T.find(x=>x.id===tid);if(!t)return void(location.hash='#/');
  let ids=topicIds(t);if(!ids.length||(id&&!ids.includes(id))){ui.filter='all';ids=t.q}
  let i=Math.max(0,ids.indexOf(id));const q=Q.get(ids[i]),v=Qt(q.id);
  const go=n=>location.hash=`#/learn/${tid}/${ids[n]}`;
  const answer=el('div',{class:'body'}),full=()=>[option(v.a[0],'✓','ok',tx('Richtige Antwort','Right answer')),help(q.id)||'',wrongs(v),german(q.id)||''],show=()=>answer.replaceChildren(...full());
  const fill=()=>ui.think?answer.replaceChildren(el('p',{style:'margin:0'},tx('Überleg dir zuerst deine Antwort.','Think about your answer first.')),el('div',{},el('button',{class:'main',onclick:show},tx('Antwort zeigen','Show the answer')))):show();
  if(Play.has(q.id)){const box=el('div',{class:'reveal'},el('button',{onclick:()=>open()},tx('Antwort zeigen','Show the answer'))),open=()=>box.replaceChildren(...full());answer.replaceChildren(Play.make(q.id,()=>open(),()=>[ui.en,ui.tr,ui.de]),box)}
  else fill();
  const jump=el('select',{class:'jump','aria-label':tx('Zur Frage springen','Go to question'),onchange:e=>go(+e.target.value)},ids.map((x,n)=>el('option',{value:n,selected:n===i},tx(`${n+1} von ${ids.length}`,`${n+1} of ${ids.length}`))));
  app.replaceChildren(el('div',{class:'wrap study'},
    el('div',{class:'bar'},el('div',{},el('h1',{},title(t)),TR?el('p',{},under(t)):null),
      Play.has(q.id)?null:el('label',{class:'sw'},el('input',{type:'checkbox',id:'think',checked:ui.think,onchange:e=>{ui.think=e.target.checked;fill()}}),tx('Erst selbst überlegen','Let me think first'))),
    el('article',{class:'card'},head(v,num(q)),answer),
    el('nav',{class:'nav','aria-label':tx('Fragen','Questions')},el('button',{disabled:!i,onclick:()=>go(i-1)},tx('Zurück','Back')),jump,
      i<ids.length-1?el('button',{class:'main',onclick:()=>go(i+1)},tx('Weiter','Next')):el('a',{class:'btn main',href:'#/'},tx('Alle Themen','All topics'))),
    t===TRY?'':el('p',{style:'margin:0'},el('a',{href:`#/test/${tid}`},tx('Teste mich zu diesem Thema','Test me on this topic')))));
  keys=e=>{if(e.key==='ArrowRight'&&i<ids.length-1)go(i+1);if(e.key==='ArrowLeft'&&i)go(i-1)};
}

function setup(tid){
  let topic=T.some(t=>t.id===tid)?tid:'all',num=10;
  const sel=el('select',{class:'jump',id:'topic',style:'max-width:100%;width:100%',onchange:e=>{topic=e.target.value;count()}},el('option',{value:'all'},tx('Alle Themen','All topics')),T.map(t=>el('option',{value:t.id,selected:t.id===topic},TR?`${t.de} (${t.en})`:title(t))));
  const pool=()=>(topic==='all'?T:T.filter(t=>t.id===topic)).flatMap(topicIds);
  const note=el('p',{style:'margin:0','aria-live':'polite'}),start=el('button',{class:'main',onclick:()=>{test={ids:shuffle(pool()).slice(0,num),i:0,pick:{},order:{}};for(const id of test.ids)test.order[id]=shuffle([0,1,2,3]);location.hash='#/run'}},tx('Los geht’s','Start'));
  const count=()=>{const n=pool().length;start.disabled=!n;note.textContent=n?tx(`Du bekommst ${Math.min(n,num)} ${Math.min(n,num)>1?'Fragen':'Frage'}. Ohne Uhr. Die Antworten siehst du am Ende.`,`You get ${Math.min(n,num)} question${Math.min(n,num)>1?'s':''}. No clock. You see the answers at the end.`):tx('Dieses Thema hat keine Fragen für den gewählten Führerschein.','This topic has no questions for the licence you chose.')};
  const group=(label,items,cur,set)=>{const box=el('div',{class:'row chips'},items.map(([v,n])=>el('button',{type:'button','aria-pressed':String(v===cur),onclick:e=>{for(const b of box.children)b.setAttribute('aria-pressed',String(b===e.target));set(v);count()}},n)));return el('fieldset',{},el('legend',{},label),box)};
  app.replaceChildren(el('div',{class:'wrap study'},el('h1',{style:'font-size:36px'},tx('Teste mich','Test me')),el('div',{class:'set'},
    el('div',{},el('label',{for:'topic',style:'font-weight:600;display:block;margin-bottom:8px'},tx('Thema','Topic')),sel),
    group(tx('Führerschein','Licence'),Object.entries(FILTER).map(([k,[n]])=>[k,n]),ui.filter,v=>ui.filter=v),
    group(tx('Anzahl der Fragen','Number of questions'),[[10,'10'],[20,'20'],[30,'30'],[1e9,tx('Alle','All')]],num,v=>num=v),note,el('div',{class:'row'},start,el('a',{class:'btn',href:'#/'},tx('Zurück zu den Themen','Back to topics'))))));
  count();
}
function run(){
  if(!test)return void(location.hash='#/test');
  const {ids,i}=test,q=Q.get(ids[i]),v=Qt(q.id),ord=test.order[q.id];
  const go=n=>{test.i=n;render()};
  const opts=el('ul',{class:'opts'},ord.map((a,k)=>el('li',{},el('button',{class:'opt'+(test.pick[q.id]===a?' sel':''),'aria-pressed':String(test.pick[q.id]===a),onclick:()=>{test.pick[q.id]=a;for(const[n,b]of[...opts.querySelectorAll('button')].entries()){b.classList.toggle('sel',ord[n]===a);b.setAttribute('aria-pressed',String(ord[n]===a))}}},el('i',{},'abcd'[k]),el('span',{lang:QL()},inline(v.a[a]))))));
  app.replaceChildren(el('div',{class:'wrap study'},el('article',{class:'card'},head(v,tx(`Frage ${i+1} von ${ids.length}`,`Question ${i+1} of ${ids.length}`)),el('div',{class:'body'},opts)),
    el('nav',{class:'nav','aria-label':tx('Fragen','Questions')},el('button',{disabled:!i,onclick:()=>go(i-1)},tx('Zurück','Back')),el('button',{onclick:()=>location.hash='#/result'},tx('Beenden','Finish now')),
      el('button',{class:'main',onclick:()=>i<ids.length-1?go(i+1):location.hash='#/result'},i<ids.length-1?tx('Weiter','Next'):tx('Antworten','See answers')))));
}
function result(){
  if(!test)return void(location.hash='#/test');
  const seen=test.ids.filter(id=>id in test.pick),ok=seen.filter(id=>test.pick[id]===0),again=test.ids.filter(id=>test.pick[id]!==0);
  const list=el('div',{class:'study',style:'padding:0'},[...again,...ok].map(id=>{const q=Q.get(id),v=Qt(id),p=test.pick[id];
    return el('article',{class:'card'},head(v,num(q)),el('div',{class:'body'},p>0?option(v.a[p],'✕','no',tx('Deine Antwort','Your answer')):null,option(v.a[0],'✓','ok',p===0?tx('Deine Antwort ist richtig','Your answer, right'):p==null?tx('Richtige Antwort (du hast sie übersprungen)','Right answer (you skipped this one)'):tx('Richtige Antwort','Right answer')),help(id),german(id)))}));
  app.replaceChildren(el('div',{class:'wrap study'},el('h1',{class:'res'},tx(`${ok.length} von ${test.ids.length} richtig`,`${ok.length} of ${test.ids.length} right`)),el('p',{style:'margin:0'},again.length?tx('Zuerst kommen die Fragen, die du noch einmal ansehen solltest.','The ones to look at again come first.'):tx('Alles richtig. Such dir ein anderes Thema aus, wenn du magst.','All right. Pick another topic when you like.')),
    el('div',{class:'row'},again.length?el('button',{class:'main',onclick:()=>{test={ids:shuffle(again),i:0,pick:{},order:Object.fromEntries(again.map(x=>[x,shuffle([0,1,2,3])]))};location.hash='#/run'}},tx('Diese noch einmal','Try those again')):null,el('a',{class:'btn',href:'#/test'},tx('Neuer Test','New test')),el('a',{class:'btn',href:'#/'},tx('Alle Themen','All topics'))),list));
}

let keys=null,yacht=null;   // boat.js and the 3D library load only when the yacht is opened
function boat(part){
  const here=()=>/^#\/boat(\/|$)/.test(location.hash);
  if(!yacht)app.replaceChildren(el('p',{class:'wrap'},tx('Das Boot wird geladen…','Loading the boat…')));
  import('/boat.js').then(m=>{yacht=m;if(here())return m.open({app,el,ui,topics:T,text:id=>plain(Qt(id).q),current:here},part)}).catch(()=>here()&&app.replaceChildren(el('p',{class:'wrap'},tx('Das Boot konnte nicht geladen werden. Prüfe die Verbindung und lade die Seite neu.','The boat could not be loaded. Check your connection and reload the page.'))));
}
addEventListener('keydown',e=>{if(keys&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))keys(e)});
function render(){
  keys=null;
  const [p,a,b]=location.hash.replace(/^#\/?/,'').split('/').map(decodeURIComponent);
  if(p!=='boat')yacht?.close();
  ({boat:()=>boat(a),learn:()=>learn(a,b),test:()=>setup(a),run,result}[p]||home)();
  scrollTo(0,0);
}
addEventListener('hashchange',()=>{render();app.focus({preventScroll:true})});
if(!ui.de){for(const e of document.querySelectorAll('[data-en]'))e.textContent=e.dataset.en;document.title='SBF theory training'}
if(TR)$('#own').textContent='English and Turkish help is our own, not official, and not yet checked by a sailing instructor. The same goes for the drawings you can tap and turn. In the exam only the German text counts.';
$('#helps').hidden=!TR;
{const s=$('#switch');s.hidden=TR;const to=ui.de?'/en':'/',aim=()=>s.href=to+location.hash;if(!ui.de){s.textContent='Deutsch';s.lang=s.hreflang='de'}aim();addEventListener('hashchange',aim);s.addEventListener('click',aim)}   // same place in the other language
for(const l of['en','tr'])$('#'+l).addEventListener('click',e=>{ui[l]=!ui[l];e.currentTarget.setAttribute('aria-pressed',String(ui[l]));if(!location.hash.startsWith('#/test')){const y=scrollY;render();scrollTo(0,y)}});
Promise.all(['questions','topics','help',...(QL()==='en'?['en']:[])].map(n=>fetch(`/data/${n}.json`).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}))).then(([q,t,h,e])=>{E=e||{};Q=new Map(q.questions.map(x=>[x.id,x]));T=t;H=h;render()}).catch(()=>app.replaceChildren(el('p',{class:'wrap'},tx('Die Fragen konnten nicht geladen werden. Prüfe die Verbindung und lade die Seite neu.','The questions could not be loaded. Check your connection and reload the page.'))));
}
