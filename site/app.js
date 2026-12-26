'use strict';
{
const $=(s,e=document)=>e.querySelector(s), app=$('#app');
// All text goes in through textContent, never as HTML.
const el=(tag,props={},...kids)=>{const e=document.createElement(tag);for(const[k,v]of Object.entries(props)){if(k==='class')e.className=v;else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);else if(v===true)e.setAttribute(k,'');else if(v!==false&&v!=null)e.setAttribute(k,v)}e.append(...kids.flat().filter(x=>x!=null&&x!==false));return e};
const CAT={basis:'Basic questions',see:'SBF See',binnen:'SBF Binnen',segeln:'SBF Binnen, sailing'};
const FILTER={all:['All',['basis','see','binnen','segeln']],see:['SBF See',['basis','see']],binnen:['SBF Binnen',['basis','binnen']],segeln:['Sailing',['segeln']]};
let Q,T,H,test=null;
const TR=/^\/tr\/?$/.test(location.pathname);   // Turkish help shows only at /tr
const ui={en:true,tr:TR,filter:'all',think:false,find:''};   // kept in memory only
const inSet=id=>FILTER[ui.filter][1].includes(Q.get(id).cat);
const TRY={id:'try',de:'Ausprobieren',en:'Learn by doing',tr:'Yaparak öğren',q:Play.ids};   // every question with an exercise from play.js
const topicIds=t=>t.q.filter(inSet);
const plain=s=>s.map(x=>typeof x==='string'?x:'').join(' ').replace(/\s+/g,' ').trim();
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const inline=(seg,first)=>seg.map(x=>typeof x==='string'?x:el('span',{class:'in'},el('img',{src:'/'+x.img,alt:'Signal'})));
function question(seg){ // pictures after the text go below it, pictures inside a sentence stay in it
  let cut=seg.length;while(cut&&typeof seg[cut-1]!=='string')cut--;
  const pics=seg.slice(cut);
  return[el('h2',{lang:'de'},inline(seg.slice(0,cut))),pics.length?el('div',{class:'pic'},pics.map((p,i)=>el('span',{},el('img',{src:'/'+p.img,alt:'Picture '+(i+1)+' for this question'})))):null];
}
const option=(seg,letter,cls,tag)=>el('div',{class:'opt '+(cls||'')},el('i',{},letter),el('span',{lang:'de'},inline(seg),tag?el('span',{class:'tag',lang:'en'},tag):null));
function help(id){
  const h=H[id];if(!h||!(ui.en||ui.tr))return null;
  return el('div',{class:'why'},ui.en?el('div',{},el('h3',{},'In English'),el('p',{},h[0])):null,ui.tr?el('div',{lang:'tr'},el('h3',{},'Türkçe'),el('p',{},h[1])):null);
}
function head(q,label){
  return el('div',{class:'q'},el('p',{class:'n'},el('span',{},label)),question(q.q));
}
function wrongs(q){return el('details',{},el('summary',{},'Show the wrong answers'),el('ul',{class:'opts'},q.a.slice(1).map(a=>el('li',{},option(a,'✕')))))}

function home(){
  const filters=el('div',{class:'row chips',role:'group','aria-label':'Licence'},Object.entries(FILTER).map(([k,[n]])=>el('button',{'aria-pressed':String(ui.filter===k),onclick:()=>{ui.filter=k;for(const b of filters.children)b.setAttribute('aria-pressed',String(b.textContent===n));list()}},n)));
  const out=el('div'),search=el('input',{type:'search',id:'find',placeholder:'Vorstag, Halse, Tonne…',value:ui.find,oninput:e=>{ui.find=e.target.value;list()}});
  function list(){
    const f=ui.find.trim().toLocaleLowerCase('de');out.replaceChildren();
    if(f.length>1){
      const hit=[];for(const t of T)for(const id of topicIds(t)){const q=Q.get(id);if([plain(q.q),plain(q.a[0]),...(H[id]||[])].some(s=>s.toLocaleLowerCase('de').includes(f)))hit.push([t,id])}
      out.append(el('section',{class:'group'},el('h2',{},hit.length?`${hit.length} question${hit.length>1?'s':''} found`:'Nothing found. Try another word.'),el('ul',{class:'topics'},hit.slice(0,60).map(([t,id])=>el('li',{},el('a',{href:`#/learn/${t.id}/${id}`},el('strong',{lang:'de'},plain(Q.get(id).q)),el('small',{},t.en)))))));
      if(hit.length>60)out.append(el('p',{},'Showing the first 60.'));
      return;
    }
    const tries=topicIds(TRY).length;
    if(tries)out.append(el('a',{class:'try',href:'#/learn/try'},el('span',{},el('strong',{lang:'de'},TRY.de),el('small',{},[ui.en&&TRY.en,ui.tr&&TRY.tr].filter(Boolean).join(' · ')||TRY.en),el('span',{},'Tap the boat that gives way, switch on the lights, turn the boat in the wind.')),el('b',{'aria-label':tries+' questions'},String(tries))));
    out.append(el('a',{class:'try',href:'#/boat'},el('span',{},el('strong',{lang:'de'},'Die Teile der Yacht'),el('small',{},[ui.en&&'Parts of the yacht',ui.tr&&'Yatın parçaları'].filter(Boolean).join(' · ')||'Parts of the yacht'),el('span',{},'Turn a 3D yacht, zoom in, and tap sails, lines and fittings to see their names.')),el('b',{},'3D')));
    for(const g of new Set(T.map(t=>t.group))){
      const ts=T.filter(t=>t.group===g&&topicIds(t).length);if(!ts.length)continue;
      out.append(el('section',{class:'group'},el('h2',{},g),el('ul',{class:'topics'},ts.map(t=>el('li',{},el('a',{href:`#/learn/${t.id}`},el('strong',{lang:'de'},t.de),el('small',{},[ui.en&&t.en,ui.tr&&t.tr].filter(Boolean).join(' · ')||t.en),el('b',{'aria-label':topicIds(t).length+' questions'},String(topicIds(t).length))))))));
    }
  }
  list();
  app.replaceChildren(chart(),el('div',{class:'wrap'},el('div',{class:'tools'},el('div',{},el('label',{for:'find'},'Find a word'),search),filters),out));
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
  h.append(el('div',{class:'wrap'},el('h1',{},'Learn the SBF theory at your own pace'),el('p',{},`${Q.size} official questions for SBF See and SBF Binnen, with the answer and a short explanation. No clock, no account.`),el('div',{class:'row'},el('a',{class:'btn main',href:'#/learn/wind'},'Start with wind and courses'),el('a',{class:'btn',href:'#/boat'},'Explore the yacht'),el('a',{class:'btn',href:'#/test'},'Test me'))));
  return h;
}

function learn(tid,id){
  const t=tid==='try'?TRY:T.find(x=>x.id===tid);if(!t)return void(location.hash='#/');
  let ids=topicIds(t);if(!ids.length||(id&&!ids.includes(id))){ui.filter='all';ids=t.q}
  let i=Math.max(0,ids.indexOf(id));const q=Q.get(ids[i]);
  const go=n=>location.hash=`#/learn/${tid}/${ids[n]}`;
  const answer=el('div',{class:'body'}),show=()=>answer.replaceChildren(option(q.a[0],'✓','ok','Right answer'),help(q.id)||'',wrongs(q));
  const fill=()=>ui.think?answer.replaceChildren(el('p',{style:'margin:0'},'Think about your answer first.'),el('div',{},el('button',{class:'main',onclick:show},'Show the answer'))):show();
  if(Play.has(q.id)){const box=el('div',{class:'reveal'},el('button',{onclick:()=>open()},'Show the answer')),open=()=>box.replaceChildren(option(q.a[0],'✓','ok','Right answer'),help(q.id)||'',wrongs(q));answer.replaceChildren(Play.make(q.id,()=>open(),()=>[ui.en,ui.tr]),box)}
  else fill();
  const jump=el('select',{class:'jump','aria-label':'Go to question',onchange:e=>go(+e.target.value)},ids.map((x,n)=>el('option',{value:n,selected:n===i},`${n+1} of ${ids.length}`)));
  app.replaceChildren(el('div',{class:'wrap study'},
    el('div',{class:'bar'},el('div',{},el('h1',{lang:'de'},t.de),el('p',{},[ui.en&&t.en,ui.tr&&t.tr].filter(Boolean).join(' · '))),
      Play.has(q.id)?null:el('label',{class:'sw'},el('input',{type:'checkbox',id:'think',checked:ui.think,onchange:e=>{ui.think=e.target.checked;fill()}}),'Let me think first')),
    el('article',{class:'card'},head(q,`${CAT[q.cat]}, official no. ${q.n}`),answer),
    el('nav',{class:'nav','aria-label':'Questions'},el('button',{disabled:!i,onclick:()=>go(i-1)},'Back'),jump,
      i<ids.length-1?el('button',{class:'main',onclick:()=>go(i+1)},'Next'):el('a',{class:'btn main',href:'#/'},'All topics')),
    t===TRY?'':el('p',{style:'margin:0'},el('a',{href:`#/test/${tid}`},'Test me on this topic'))));
  keys=e=>{if(e.key==='ArrowRight'&&i<ids.length-1)go(i+1);if(e.key==='ArrowLeft'&&i)go(i-1)};
}

function setup(tid){
  let topic=T.some(t=>t.id===tid)?tid:'all',num=10;
  const sel=el('select',{class:'jump',id:'topic',style:'max-width:100%;width:100%',onchange:e=>{topic=e.target.value;count()}},el('option',{value:'all'},'All topics'),T.map(t=>el('option',{value:t.id,selected:t.id===topic},`${t.de} (${t.en})`)));
  const pool=()=>(topic==='all'?T:T.filter(t=>t.id===topic)).flatMap(topicIds);
  const note=el('p',{style:'margin:0','aria-live':'polite'}),start=el('button',{class:'main',onclick:()=>{test={ids:shuffle(pool()).slice(0,num),i:0,pick:{},order:{}};for(const id of test.ids)test.order[id]=shuffle([0,1,2,3]);location.hash='#/run'}},'Start');
  const count=()=>{const n=pool().length;start.disabled=!n;note.textContent=n?`You get ${Math.min(n,num)} question${Math.min(n,num)>1?'s':''}. No clock. You see the answers at the end.`:'This topic has no questions for the licence you chose.'};
  const group=(label,items,cur,set)=>{const box=el('div',{class:'row chips'},items.map(([v,n])=>el('button',{type:'button','aria-pressed':String(v===cur),onclick:e=>{for(const b of box.children)b.setAttribute('aria-pressed',String(b===e.target));set(v);count()}},n)));return el('fieldset',{},el('legend',{},label),box)};
  app.replaceChildren(el('div',{class:'wrap study'},el('h1',{style:'font-size:36px'},'Test me'),el('div',{class:'set'},
    el('div',{},el('label',{for:'topic',style:'font-weight:600;display:block;margin-bottom:8px'},'Topic'),sel),
    group('Licence',Object.entries(FILTER).map(([k,[n]])=>[k,n]),ui.filter,v=>ui.filter=v),
    group('Number of questions',[[10,'10'],[20,'20'],[30,'30'],[1e9,'All']],num,v=>num=v),note,el('div',{class:'row'},start,el('a',{class:'btn',href:'#/'},'Back to topics')))));
  count();
}
function run(){
  if(!test)return void(location.hash='#/test');
  const {ids,i}=test,q=Q.get(ids[i]),ord=test.order[q.id];
  const go=n=>{test.i=n;render()};
  const opts=el('ul',{class:'opts'},ord.map((a,k)=>el('li',{},el('button',{class:'opt'+(test.pick[q.id]===a?' sel':''),'aria-pressed':String(test.pick[q.id]===a),onclick:()=>{test.pick[q.id]=a;for(const[n,b]of[...opts.querySelectorAll('button')].entries()){b.classList.toggle('sel',ord[n]===a);b.setAttribute('aria-pressed',String(ord[n]===a))}}},el('i',{},'abcd'[k]),el('span',{lang:'de'},inline(q.a[a]))))));
  app.replaceChildren(el('div',{class:'wrap study'},el('article',{class:'card'},head(q,`Question ${i+1} of ${ids.length}`),el('div',{class:'body'},opts)),
    el('nav',{class:'nav','aria-label':'Questions'},el('button',{disabled:!i,onclick:()=>go(i-1)},'Back'),el('button',{onclick:()=>location.hash='#/result'},'Finish now'),
      el('button',{class:'main',onclick:()=>i<ids.length-1?go(i+1):location.hash='#/result'},i<ids.length-1?'Next':'See answers'))));
}
function result(){
  if(!test)return void(location.hash='#/test');
  const seen=test.ids.filter(id=>id in test.pick),ok=seen.filter(id=>test.pick[id]===0),again=test.ids.filter(id=>test.pick[id]!==0);
  const list=el('div',{class:'study',style:'padding:0'},[...again,...ok].map(id=>{const q=Q.get(id),p=test.pick[id];
    return el('article',{class:'card'},head(q,`${CAT[q.cat]}, official no. ${q.n}`),el('div',{class:'body'},p>0?option(q.a[p],'✕','no','Your answer'):null,option(q.a[0],'✓','ok',p===0?'Your answer, right':p==null?'Right answer (you skipped this one)':'Right answer'),help(id)))}));
  app.replaceChildren(el('div',{class:'wrap study'},el('h1',{class:'res'},`${ok.length} of ${test.ids.length} right`),el('p',{style:'margin:0'},again.length?'The ones to look at again come first.':'All right. Pick another topic when you like.'),
    el('div',{class:'row'},again.length?el('button',{class:'main',onclick:()=>{test={ids:shuffle(again),i:0,pick:{},order:Object.fromEntries(again.map(x=>[x,shuffle([0,1,2,3])]))};location.hash='#/run'}},'Try those again'):null,el('a',{class:'btn',href:'#/test'},'New test'),el('a',{class:'btn',href:'#/'},'All topics')),list));
}

let keys=null,yacht=null;   // boat.js and the 3D library load only when the yacht is opened
function boat(part){
  const here=()=>/^#\/boat(\/|$)/.test(location.hash);
  if(!yacht)app.replaceChildren(el('p',{class:'wrap'},'Loading the yacht…'));
  import('/boat.js').then(m=>{yacht=m;if(here())return m.open({app,el,ui,topics:T,text:id=>plain(Q.get(id).q),current:here},part)}).catch(()=>here()&&app.replaceChildren(el('p',{class:'wrap'},'The yacht could not be loaded. Check your connection and reload the page.')));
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
if(TR){$('#tr').hidden=false;$('#helpnote').textContent='English and Turkish help'}
for(const l of['en','tr'])$('#'+l).addEventListener('click',e=>{ui[l]=!ui[l];e.currentTarget.setAttribute('aria-pressed',String(ui[l]));if(!location.hash.startsWith('#/test')){const y=scrollY;render();scrollTo(0,y)}});
Promise.all(['questions','topics','help'].map(n=>fetch(`/data/${n}.json`).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}))).then(([q,t,h])=>{Q=new Map(q.questions.map(x=>[x.id,x]));T=t;H=h;render()}).catch(()=>app.replaceChildren(el('p',{class:'wrap'},'The questions could not be loaded. Check your connection and reload the page.')));
}
