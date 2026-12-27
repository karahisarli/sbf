// "Segeln lernen in 2D": five short chapters seen from above, one idea each. Address: #/2d/<chapter>.
// The manoeuvres are not written here: the page plays the steps of sim/data/manoeuvres.json, like the simulator.
import {courseName} from '/sim/physics.js';
import {film,sheetAngle,mix,norm} from '/basics-film.js';

const rad=d=>d*Math.PI/180,dir=h=>[Math.sin(rad(h)),-Math.cos(rad(h))];   // 0 = up, clockwise, y points down
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)),{tx,turkish:TR,lang}=SITE;
const calm=matchMedia('(prefers-reduced-motion:reduce)');
const W=460,H=370;
export const CHAPTERS=[
  {id:'wind',sim:'wind-finden',tab:['Wind','Wind','Rüzgâr'],title:['Woher kommt der Wind?','Where does the wind come from?','Rüzgâr nereden geliyor?'],
    lead:['Zieh den orangen Pfeil um das Boot. Luv ist die Seite, von der der Wind kommt. Lee ist die andere.','Drag the orange arrow round the boat. Windward is the side the wind comes from. Leeward is the other side.','Turuncu oku teknenin etrafında sürükle. Luv rüzgârın geldiği taraf, Lee gittiği taraftır.']},
  {id:'kurse',sim:'kurse-zum-wind',tab:['Kurse','Courses','Seyirler'],title:['Die Kurse zum Wind','The points of sail','Rüzgâra göre seyirler'],
    lead:['Der Wind kommt von oben. Dreh das Boot am blauen Punkt und schau, wie die Segel mitgehen.','The wind comes from the top. Turn the boat by the blue dot and watch the sails follow.','Rüzgâr yukarıdan geliyor. Tekneyi mavi noktadan döndür, yelkenlerin nasıl değiştiğine bak.']},
  {id:'trimm',sim:'segeltrimm',tab:['Trimm','Trim','Ayar'],title:['Segel richtig einstellen','Setting the sails','Yelkenleri ayarlamak'],
    lead:['Fier die Schoten, bis die Segel killen, also flattern. Dann hol sie dicht, bis sie gerade ruhig stehen.','Ease the sheets until the sails flap. Then pull them in until they just stop.','Iskotaları yelkenler yapraklayana kadar boşla. Sonra yapraklama bitene kadar al.']},
  {id:'wende',sim:'wende',man:'wende',tab:['Wende','Tack','Tramola']},
  {id:'halse',sim:'halse',man:'halse',tab:['Halse','Gybe','Kavança']},
];
// [German, English, Turkish] or {de,en,tr}; Turkish stands below the English at /tr
let el,ui;
const main=t=>Array.isArray(t)?t[lang==='de'?0:1]:t[lang],turk=t=>Array.isArray(t)?t[2]:t.tr;
const text=(tag,t,props={})=>[el(tag,props,main(t)),TR&&ui.tr&&turk(t)?el(tag,{...props,lang:'tr',class:((props.class||'')+' tr').trim()},turk(t)):null];
const name=t=>TR?t[0]:main(t);   // names on the drawings: German at / and /tr

/* ---------------------------------------------------------------- drawing: only fixed strings and numbers from here go into the SVG */
const arrow=(x1,y1,x2,y2,c,w)=>{const L=Math.hypot(x2-x1,y2-y1),a=Math.atan2(y2-y1,x2-x1)*180/Math.PI,k=w*2.1;return`<g transform="translate(${x1} ${y1}) rotate(${a})" fill="${c}"><path d="M0 ${-w/2}H${L-k+1}V${w/2}H0Z"/><path d="M${L-k} ${-k*.62}L${L} 0L${L-k} ${k*.62}Z"/></g>`};
// light lines that run with the wind; turned round the middle of the picture
const streams=()=>{let s='';for(let i=0;i<9;i++)s+=`<path class="flow" style="animation-delay:${-(i*7%9)*.4}s" d="M${-280+i*70} -330V330"/>`;return s};
const picture=(label,body)=>{const d=el('div',{class:'sea'});d.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="group"><g class="wind" transform="translate(${W/2} ${H/2})">${streams()}</g>${body}</svg>`;d.firstChild.setAttribute('aria-label',label);return d};
const HULL='<path d="M0-36C11-22 15 0 12 28H-12C-15 0-11-22 0-36Z" fill="#fff" stroke="#0b2536" stroke-width="1.8" stroke-linejoin="round"/><path d="M-7 2H7L8 24H-8Z" fill="#dbe6ea" stroke="#0b2536" stroke-width=".8"/>';
const BOAT=`<g class="rud"><path d="M0 0V12" stroke="#0b2536" stroke-width="3.4" stroke-linecap="round"/></g>${HULL}<g class="rud"><path class="tiller" d="M0-1V-15"/></g><g class="crew" fill="#0b2536" stroke="#fff" stroke-width="1"><circle r="3.6"/><circle r="3.6"/></g><g fill="none" stroke="var(--sail)" stroke-linecap="round" stroke-linejoin="round"><path class="jib" stroke-width="3"/><path class="boom" stroke="#0b2536" stroke-width="1.2"/><path class="main" stroke-width="3.6"/></g><circle cy="-10" r="2.3" fill="#0b2536"/>`;
/* s: x, y, h heading, scale, boom and jib (degrees, + = starboard), belly and jibBelly (+1 = to starboard), flap and jibFlap 0..1, rudder (+ = turns to starboard), crew (+1 = sits to starboard), t seconds */
function drawBoat(g,s){
  const q=c=>g.querySelector(c);
  g.setAttribute('transform',`translate(${s.x.toFixed(2)} ${s.y.toFixed(2)}) rotate(${s.h.toFixed(2)}) scale(${s.scale})`);
  const sail=(x,y,L,a,lee,flap)=>{const b=rad(a),dx=Math.sin(b),dy=Math.cos(b),px=dy,py=-dx,n=12;let d='';
    for(let i=0;i<=n;i++){const u=i/n,full=Math.sin(Math.PI*Math.pow(u,.8))*L*.13*lee*(1-flap),wave=flap*Math.sin(u*9-s.t*13)*L*.09*Math.min(1,u*3);d+=(i?'L':'M')+(x+dx*L*u+px*(full+wave)).toFixed(2)+' '+(y+dy*L*u+py*(full+wave)).toFixed(2)}return d};
  q('.main').setAttribute('d',sail(0,-10,31,s.boom,s.belly,s.flap));
  q('.boom').setAttribute('d',`M0-10L${(Math.sin(rad(s.boom))*31).toFixed(2)} ${(Math.cos(rad(s.boom))*31-10).toFixed(2)}`);
  q('.jib').setAttribute('d',sail(0,-34,22,s.jib,s.jibBelly,s.jibFlap));
  for(const r of g.querySelectorAll('.rud'))r.setAttribute('transform',`translate(0 28) rotate(${(-30*(s.rudder||0)).toFixed(1)})`);
  const[c1,c2]=q('.crew').children;c1.setAttribute('cx',s.crew*8.5);c1.setAttribute('cy',16);c2.setAttribute('cx',s.crew*9.5);c2.setAttribute('cy',5);
}
// sails for a boat that simply sails; twa is + when the wind comes from starboard
const LUFF=33;
function trimmed(twa,sheet=0){
  const a=Math.abs(twa),lee=twa>0?-1:1,flap=clamp((LUFF+5-a)/12,0,1);
  return{boom:lee*clamp(sheetAngle(a)+sheet,2,85),jib:lee*clamp(sheetAngle(a)*.85+6+sheet,4,75),belly:lee,jibBelly:lee,flap,jibFlap:flap,crew:-lee*(a<120?1:.55)};
}
/* Runs draw(t, dt) while it returns true and the page is still shown. */
function loop(root,draw){
  let on=false,last=0;
  const tick=now=>{if(!root.isConnected&&last){on=false;return}const dt=last?Math.min(.05,(now-last)/1000):.016;last=now;if(draw(now/1000,dt))requestAnimationFrame(tick);else on=false};
  return()=>{if(!on){on=true;last=0;requestAnimationFrame(tick)}};
}
const follow=(cur,want,dt)=>calm.matches?want:Math.abs(want-cur)<.15?want:cur+(want-cur)*(1-Math.exp(-dt*9));
const SAILS=['boom','jib','belly','jibBelly','flap','jibFlap','crew'];
/** Drag something round a centre; the handle also takes arrow keys. Touches elsewhere still scroll the page. */
function turnable(svg,handles,cx,cy,set,get,step=5){
  const at=e=>{const q=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());return Math.atan2(q.x-cx,cy-q.y)*180/Math.PI};
  let grip=null;
  for(const h of handles){
    h.addEventListener('touchstart',e=>e.preventDefault(),{passive:false});   // touch-action alone does not hold the page still for parts of an SVG
    h.addEventListener('pointerdown',e=>{e.preventDefault();grip=norm(get()-at(e));if(h.dataset.jump)grip=0;svg.setPointerCapture(e.pointerId);svg.classList.add('held')});
    h.addEventListener('keydown',e=>{const k={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];if(k){e.preventDefault();set(norm(get()+k*step))}});
  }
  svg.addEventListener('pointermove',e=>{if(grip!==null)set(norm(at(e)+grip))});
  for(const n of['pointerup','pointercancel'])svg.addEventListener(n,()=>{grip=null;svg.classList.remove('held')});
}
const meter=label=>{const i=el('i'),b=el('div',{class:'meter'},el('span',{},label),el('div',{},i));return[b,v=>i.style.width=clamp(v,2,100)+'%']};
const read=()=>el('div',{class:'read','aria-live':'polite'});
const fill=(box,...kids)=>box.replaceChildren(...kids.flat(3).filter(Boolean));

/* ---------------------------------------------------------------- 1. wind */
function wind(){
  const cx=230,cy=185,R=122;let from=60,cur=null;
  const pic=picture(tx('Ein Boot von oben, der Wind weht um das Boot','A boat from above, the wind blows round the boat'),
    `<g class="halves" transform="translate(${cx} ${cy})"><path d="M${-R} 0A${R} ${R} 0 0 1 ${R} 0Z" fill="var(--wind)" fill-opacity=".2"/><path d="M${-R} 0A${R} ${R} 0 0 0 ${R} 0Z" fill="var(--windboat)" fill-opacity=".22"/></g><g class="boat"></g>
    <text class="nam big luv">${name(['Luv','Windward'])}</text><text class="nam big lee">${name(['Lee','Leeward'])}</text>
    <g class="grab" data-jump="1" tabindex="0" role="slider" aria-valuemin="-180" aria-valuemax="180" aria-label="${tx('Windrichtung','Wind direction')}"><circle r="34" fill="transparent"/>${arrow(0,-30,0,26,'var(--wind)',13)}</g>`);
  const svg=pic.firstChild,g=svg.querySelector('.boat'),hand=svg.querySelector('.grab'),out=read();g.innerHTML=BOAT;
  const run=loop(pic,(t,dt)=>{
    const want=trimmed(from);cur??={...want};let busy=want.flap>0&&!calm.matches;
    for(const k of SAILS){cur[k]=follow(cur[k],want[k],dt);if(cur[k]!==want[k])busy=true}
    drawBoat(g,{x:cx,y:cy+4,h:0,scale:2.15,rudder:0,t:calm.matches?0:t,...cur});return busy;
  });
  const set=v=>{
    from=Math.round(v);const[x,y]=dir(from),a=Math.abs(from),stb=from>0;
    svg.querySelector('.halves').setAttribute('transform',`translate(${cx} ${cy}) rotate(${from})`);svg.querySelector('.wind').setAttribute('transform',`translate(${W/2} ${H/2}) rotate(${from})`);
    hand.setAttribute('transform',`translate(${cx+x*152} ${cy+y*152}) rotate(${from})`);
    const put=(q,k)=>{const n=svg.querySelector(q);n.setAttribute('x',cx+x*k);n.setAttribute('y',cy+y*k+7)};put('.luv',100-24*Math.abs(x));put('.lee',-100);
    const ahead=a<15,astern=a>165;
    const big=ahead?['Wind von vorn','Wind from ahead','Rüzgâr baştan']:astern?['Wind von achtern','Wind from astern','Rüzgâr kıçtan']:stb?['Wind von Steuerbord','Wind from starboard','Rüzgâr sancaktan']:['Wind von Backbord','Wind from port','Rüzgâr iskeleden'];
    const more=ahead?['Die Segel killen, das heißt, sie flattern und ziehen nicht.','The sails flap and do not pull.','Yelkenler yapraklar, çekmez.']:astern?['„Achtern“ heißt hinten. Der Baum steht weit draußen und kann auf jeder Seite stehen.','Astern means behind. The boom is far out and can be on either side.','Kıç arkadır. Bumba iyice açıktır, iki tarafta da olabilir.']
      :stb?['Steuerbord ist rechts, wenn du nach vorn schaust. Hier ist rechts Luv und links Lee. Der Baum steht immer in Lee, die Crew sitzt in Luv.','Starboard is right when you look forward. Here right is windward and left is leeward. The boom is always to leeward, the crew sits to windward.','Sancak öne bakınca sağdır. Burada sağ Luv, sol Lee. Bumba hep Lee tarafında, ekip Luv tarafında oturur.']
      :['Backbord ist links, wenn du nach vorn schaust. Hier ist links Luv und rechts Lee. Der Baum steht immer in Lee, die Crew sitzt in Luv.','Port is left when you look forward. Here left is windward and right is leeward. The boom is always to leeward, the crew sits to windward.','İskele öne bakınca soldur. Burada sol Luv, sağ Lee. Bumba hep Lee tarafında, ekip Luv tarafında oturur.'];
    if(out.dataset.k!==main(big)){out.dataset.k=main(big);fill(out,text('h2',big),text('p',more))}
    hand.setAttribute('aria-valuenow',from);hand.setAttribute('aria-valuetext',main(big));run();
  };
  turnable(svg,[hand],cx,cy,set,()=>from);set(from);
  return{pic,panel:[out]};
}

/* ---------------------------------------------------------------- 2. courses */
const COURSE={
  'im-wind':{at:0,n:['Im Wind','Head to wind','Rüzgâra karşı'],s:['Hier zieht kein Segel. Die Segel killen, das Boot bleibt stehen.','No sail pulls here. The sails flap and the boat stops.','Burada yelken çekmez. Yelkenler yapraklar, tekne durur.']},
  'am-wind':{at:48,n:['Am Wind','Close-hauled','Orsa'],s:['So nah am Wind, wie die Segel noch ziehen. Die Segel sind dicht.','As close to the wind as the sails still pull. The sails are pulled in tight.','Yelkenlerin hâlâ çektiği en yakın açı. Yelkenler içeride.']},
  'halbwind':{at:90,n:['Halbwind','Beam reach','Apaz'],s:['Der Wind kommt von der Seite. Die Segel sind halb offen.','The wind comes from the side. The sails are half out.','Rüzgâr yandan gelir. Yelkenler yarı açık.']},
  'raumschots':{at:135,n:['Raumschots','Broad reach','Geniş apaz'],s:['Der Wind kommt schräg von hinten. Die Segel sind weit offen.','The wind comes from behind at an angle. The sails are far out.','Rüzgâr arkadan çapraz gelir. Yelkenler iyice açık.']},
  'vorm-wind':{at:180,n:['Vorm Wind','Running','Pupa'],s:['Der Wind kommt genau von hinten. Die Segel sind ganz offen. Achtung, der Baum kann überschlagen.','The wind comes from right behind. The sails are all the way out. Watch out, the boom can slam across.','Rüzgâr tam arkadan gelir. Yelkenler tam açık. Dikkat, bumba karşıya çarpabilir.']},
};
const ORDER=Object.keys(COURSE),speedOn=a=>mix([[0,3],[33,5],[45,62],[60,80],[90,100],[135,88],[165,70],[180,66]],a);
function courses(){
  const cx=230,cy=206,r0=92,r1=128;let h=90,cur=null;
  const edge=(a,r)=>{const[x,y]=dir(a);return`${(cx+x*r).toFixed(1)} ${(cy+y*r).toFixed(1)}`};
  const ring=(a,b)=>`M${edge(a,r0)}L${edge(a,r1)}A${r1} ${r1} 0 0 1 ${edge(b,r1)}L${edge(b,r0)}A${r0} ${r0} 0 0 0 ${edge(a,r0)}Z`;
  const lim=[0,38,60,110,165,180];let body='';
  ORDER.forEach((id,i)=>{const mid=(lim[i]+lim[i+1])/2;
    const spans=id==='im-wind'?[[-38,38]]:id==='vorm-wind'?[[165,195]]:[[lim[i],lim[i+1]],[-lim[i+1],-lim[i]]];
    body+=spans.map(([a,b])=>`<path class="sec ${id==='im-wind'?'dead':''}" data-c="${id}" data-s="${a<0&&id!=='im-wind'?-1:1}" d="${ring(a+.8,b-.8)}"/>`).join('');
    const lab=(x,y,an,s)=>`<text class="nam course" data-c="${id}" data-s="${s}" x="${x}" y="${y}" style="text-anchor:${an}">${name(COURSE[id].n)}</text>`;
    if(id==='im-wind')body+=lab(cx,cy-r1+24,'middle',1);else if(id==='vorm-wind')body+=lab(cx,cy+r1+24,'middle',1);
    else{const[x,y]=dir(mid);body+=lab(cx+x*(r1+7),cy+y*(r1+10)+6,'start',1)+lab(cx-x*(r1+7),cy+y*(r1+10)+6,'end',-1)}});
  const pic=picture(tx('Alle Kurse in einem Kreis, der Wind kommt von oben','All courses in one circle, the wind comes from the top'),
    `${arrow(cx,6,cx,62,'var(--wind)',13)}<text class="nam windname" x="${cx+20}" y="30" style="text-anchor:start">Wind</text>${body}<g class="boat grab2"></g><g class="grab" tabindex="0" role="slider" aria-valuemin="-180" aria-valuemax="180" aria-label="${tx('Boot drehen','Turn the boat')}"><circle r="30" fill="transparent"/><circle r="12" fill="var(--mag)" stroke="var(--panel)" stroke-width="3"/></g>`);
  const svg=pic.firstChild,g=svg.querySelector('.boat'),hand=svg.querySelector('.grab'),out=read();g.innerHTML=BOAT;
  let shown=h,goal=null;
  const[fahrt,setFahrt]=meter(tx('Fahrt','Speed'));
  const place=()=>{const[x,y]=dir(shown);hand.setAttribute('transform',`translate(${cx+x*(r0+18)} ${cy+y*(r0+18)})`)};
  const run=loop(pic,(t,dt)=>{
    let busy=false;if(goal!==null){shown=follow(shown,goal,dt*.6);h=norm(shown);if(shown===goal)goal=null;else busy=true;tell()}else shown=h;
    const want=trimmed(-h||-1);cur??={...want};if(want.flap>0&&!calm.matches)busy=true;
    for(const k of SAILS){cur[k]=follow(cur[k],want[k],dt);if(cur[k]!==want[k])busy=true}
    place();drawBoat(g,{x:cx,y:cy,h:shown,scale:2.05,rudder:0,t:calm.matches?0:t,...cur});return busy;
  });
  const luff=el('button',{onclick:()=>step(-1)}),fall=el('button',{onclick:()=>step(1)});
  for(const[b,n,s]of[[luff,['Anluven','Head up'],['zum Wind hin','towards the wind','rüzgâra doğru']],[fall,['Abfallen','Bear away'],['vom Wind weg','away from the wind','rüzgârdan uzağa']]])b.append(el('span',{},el('strong',{},name(n)),el('small',{},main(s)),TR&&ui.tr?el('small',{lang:'tr'},s[2]):''));
  function step(d){const i=ORDER.indexOf(courseName(h))+d,sd=h<0?-1:1;if(ORDER[i])glide(COURSE[ORDER[i]].at*sd||sd)}   // one degree off the wind keeps the side
  const glide=a=>{goal=shown+norm(a-shown);run()};
  function tell(){
    const id=courseName(h),c=COURSE[id],a=Math.abs(h),i=ORDER.indexOf(id);
    for(const e of svg.querySelectorAll('[data-c]'))e.classList.toggle('on',e.dataset.c===id&&(+e.dataset.s===(h<0?-1:1)||id==='im-wind'||id==='vorm-wind'));
    const sd=a<5||a>175?null:h>0?['Wind von Backbord.','Wind from port.','Rüzgâr iskeleden.']:['Wind von Steuerbord.','Wind from starboard.','Rüzgâr sancaktan.'];
    const key=id+(sd?h>0:'');if(out.dataset.k!==key){out.dataset.k=key;fill(out,text('h2',c.n),text('p',sd&&id!=='im-wind'?c.s.map((s,k)=>s+' '+sd[k]):c.s));hand.setAttribute('aria-valuetext',main(c.n))}
    hand.setAttribute('aria-valuenow',Math.round(h));setFahrt(speedOn(a));luff.disabled=i===0;fall.disabled=i===4;
  }
  turnable(svg,[hand,g],cx,cy,v=>{goal=null;h=shown=v;tell();run()},()=>h);
  svg.addEventListener('click',e=>{const n=e.target.closest('[data-c]');if(n)glide(COURSE[n.dataset.c].at*n.dataset.s||(h<0?-1:1))});
  tell();run();
  return{pic,panel:[el('div',{class:'row two'},luff,fall),out,fahrt]};
}

/* ---------------------------------------------------------------- 3. trim. Simplified: angle of the apparent wind, minus angle of the boom */
const TRIMS={'am-wind':{awa:34,heel:15},'halbwind':{awa:60,heel:10},'raumschots':{awa:98,heel:5}};
export function trimState(course,boom){
  const c=TRIMS[course],aoa=c.awa-boom,k=mix([[0,.02],[10,.12],[15,.92],[20,1],[27,.92],[45,.55],[70,.4],[100,.35]],aoa),press=mix([[0,.03],[10,.15],[20,1],[45,1.75],[90,2]],aoa);
  return{speed:k*speedOn(COURSE[course].at),heel:c.heel*press,flap:clamp((15-aoa)/9,0,1),verdict:aoa<14?'loose':aoa>27?'tight':'good'};
}
const VERDICT={
  loose:{n:['Zu lose','Too loose','Fazla boş'],s:['Die Segel killen und ziehen kaum. Hol die Schoten dichter.','The sails flap and hardly pull. Pull the sheets in.','Yelkenler yapraklar, az çeker. Iskotaları al.']},
  good:{n:['Richtig','Just right','Doğru'],s:['Die Segel stehen ruhig und das Boot läuft am schnellsten.','The sails are quiet and the boat is at its fastest.','Yelkenler sakin, tekne en hızlı hâlinde.']},
  tight:{n:['Zu dicht','Too tight','Fazla içeride'],s:['Das Boot krängt mehr und wird langsamer. Fier die Schoten.','The boat heels more and slows down. Ease the sheets.','Tekne daha çok yatar ve yavaşlar. Iskotaları boşla.']},
};
function trim(){
  const cx=150,cy=205;let course='halbwind',boom=78,cur=null,h=90;
  const pic=picture(tx('Ein Segelboot von oben und von hinten','A sailing boat from above and from behind'),
    `${arrow(cx,6,cx,62,'var(--wind)',13)}<text class="nam windname" x="${cx+20}" y="30" style="text-anchor:start">Wind</text><g class="boat"></g>
    <g class="inset"><rect x="296" y="96" width="152" height="216" rx="12" fill="var(--panel)" fill-opacity=".8"/><path d="M308 262H436" stroke="var(--windboat)" stroke-width="3"/><g class="behind"><path d="M-32-12H32C28 10 15 17 0 17S-28 10-32-12Z" fill="#fff" stroke="#0b2536" stroke-width="2"/><path d="M0-12V-122" stroke="var(--ink)" stroke-width="3.5"/><path class="cloth" fill="var(--sail)" fill-opacity=".85"/><circle class="who" cy="-19" r="6" fill="#0b2536" stroke="#fff" stroke-width="1.5"/></g><text class="nam" x="372" y="300">${tx('Von hinten','From behind')}</text></g>`);
  const svg=pic.firstChild,g=svg.querySelector('.boat'),out=read(),[fahrt,setFahrt]=meter(tx('Fahrt','Speed')),[kr,setHeel]=meter(tx('Krängung','Heel'));g.innerHTML=BOAT;let heel=null;
  const run=loop(pic,(t,dt)=>{
    const s=trimState(course,boom),want={boom,jib:Math.min(75,boom*.85+6),belly:1,jibBelly:1,flap:s.flap,jibFlap:s.flap,crew:-1};cur??={...want};heel??=s.heel;let busy=s.flap>0&&!calm.matches;
    for(const k of SAILS){cur[k]=follow(cur[k],want[k],dt);if(cur[k]!==want[k])busy=true}
    const goal=COURSE[course].at;h=follow(h,goal,dt*.6);heel=follow(heel,s.heel,dt*.6);if(h!==goal||heel!==s.heel)busy=true;
    drawBoat(g,{x:cx,y:cy,h,scale:2.7,rudder:0,t:calm.matches?0:t,...cur});
    svg.querySelector('.behind').setAttribute('transform',`translate(372 256) rotate(${heel})`);const w=6+Math.sin(rad(cur.boom))*42;
    svg.querySelector('.cloth').setAttribute('d',`M0-118Q${(w*.75+cur.flap*Math.sin(t*13)*4).toFixed(1)}-70 ${w.toFixed(1)}-24L0-22Z`);svg.querySelector('.who').setAttribute('cx',-24);
    return busy;
  });
  const slide=el('input',{type:'range',min:4,max:85,step:1,value:boom,'aria-label':tx('Schoten, von dicht bis gefiert','Sheets, from tight to eased'),oninput:e=>{boom=+e.target.value;tell()}});
  const pick=el('div',{class:'row chips three',role:'group','aria-label':tx('Kurs','Course')},Object.keys(TRIMS).map(id=>el('button',{'data-c':id,onclick:()=>{course=id;tell()}},name(COURSE[id].n))));
  function tell(){
    const s=trimState(course,boom),v=VERDICT[s.verdict];for(const b of pick.children)b.setAttribute('aria-pressed',String(b.dataset.c===course));
    if(out.dataset.k!==s.verdict){out.dataset.k=s.verdict;fill(out,text('h2',v.n),text('p',v.s))}
    slide.setAttribute('aria-valuetext',main(v.n));setFahrt(s.speed);setHeel(s.heel*3.4);run();
  }
  tell();
  return{pic,panel:[el('label',{class:'pull'},el('span',{},SITE.turkish?'Dicht (in)':tx('Dicht','In')),slide,el('span',{},SITE.turkish?'Gefiert (out)':tx('Gefiert','Out'))),out,el('div',{class:'meters'},fahrt,kr),pick,
    el('p',{class:'note'},tx('Wechsle den Kurs: Dann passt die Einstellung nicht mehr und du trimmst neu.','Change the course: the setting no longer fits and you trim again.'))]};
}

/* ---------------------------------------------------------------- 4 and 5. Wende and Halse, step by step */
function manoeuvre(m,commands){
  const f=film(m,commands),steps=m.sequence,FPS=60;
  // fit the sailed track into the picture
  const xs=f.frames.map(p=>p.x),ys=f.frames.map(p=>p.y),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),tack=m.id==='wende';
  const top=tack?92:96,k=Math.min((W-150)/(x1-x0),(H-top-68)/(y1-y0)),X=x=>W/2+(x-(x0+x1)/2)*k,Y=y=>(top+H-68)/2+(y-(y0+y1)/2)*k;
  const path=(a,b)=>{let d='';for(let i=a;i<=b;i+=4)d+=(d?'L':'M')+X(f.frames[i].x).toFixed(1)+' '+Y(f.frames[i].y).toFixed(1);return d};
  const pic=picture(tx(`${m.title.de} von oben, der Wind kommt von oben`,`${m.title.en} from above, the wind comes from the top`),
    `<path class="plan" d="${path(0,f.frames.length-1)}"/><path class="trail"/><g transform="translate(${tack?70:W/2} 0)">${arrow(0,6,0,62,'var(--wind)',13)}<text class="nam windname" x="20" y="30" style="text-anchor:start">Wind</text></g><g class="boat"></g>`);
  const svg=pic.firstChild,g=svg.querySelector('.boat'),card=el('div',{class:'read step','aria-live':'polite'}),next=el('button',{class:'main give'}),back=el('button',{onclick:()=>jump(at-1)},tx('Zurück','Back'));g.innerHTML=BOAT;
  let at=-1,pos=0;const end=()=>at<0?0:f.ends[at];
  const paint=t=>{const p=f.frames[Math.round(pos)];drawBoat(g,{...p,x:X(p.x),y:Y(p.y),scale:1.55,t:calm.matches?0:t});svg.querySelector('.trail').setAttribute('d',path(0,Math.round(pos)));return p};
  const run=loop(pic,(t,dt)=>{pos=calm.matches?end():Math.min(end(),pos+dt*FPS);const p=paint(t);return pos<end()||(p.flap>.02||p.jibFlap>.02)&&!calm.matches});
  const cmd=s=>commands[s.command],quote=c=>tx(`„${c.de}“`,`“${c.de}”`);
  const english=c=>/\((.*)\)/.exec(c.en)?.[1]||c.en;   // "Ree! (Tacking now!)" → "Tacking now!"
  const items=steps.map((s,i)=>el('li',{},el('button',{onclick:()=>jump(i)},el('b',{},String(i+1)),el('span',{},s.kind==='say'?[el('strong',{lang:'de'},quote(cmd(s))),lang==='en'?el('small',{},english(cmd(s))):null]:main(s)))));
  function jump(i){at=clamp(i,-1,steps.length-1);pos=at<1?0:f.ends[at-1];tell()}
  function tell(){
    const s=steps[at],n=steps[at+1];svg.classList.toggle('steer',!!s?.tiller);
    items.forEach((li,i)=>li.firstChild.toggleAttribute('aria-current',i===at));
    if(!s)fill(card,text('p',m.summary,{class:'lead2'}),text('p',m.why));
    else if(s.kind==='say'){const c=cmd(s);fill(card,el('p',{class:'n'},tx(`Schritt ${at+1} von ${steps.length}: Du rufst`,`Step ${at+1} of ${steps.length}: you call`)),el('h2',{lang:'de',class:'call'},quote(c)),lang==='en'?el('p',{class:'en'},english(c)):null,text('p',c.meaning),c.reply?el('p',{},tx('Die Crew antwortet: ','The crew answers: '),el('strong',{lang:'de'},quote(c.reply))):null)}
    else fill(card,el('p',{class:'n'},tx(`Schritt ${at+1} von ${steps.length}: ${s.who==='crew'?'Die Crew':'Du am Ruder'}`,`Step ${at+1} of ${steps.length}: ${s.who==='crew'?'the crew':'you at the helm'}`)),text('h2',s),!n?text('p',m.end):null);
    back.disabled=at<0;next.onclick=()=>jump(n?at+1:-1);fill(next,!n?tx('Noch einmal','Once more'):n.kind==='say'?el('span',{lang:'de'},quote(cmd(n))):at<0?tx('Los geht’s','Start'):tx('Weiter','Next'));
    run();
  }
  tell();
  const below=el('div',{class:'below'},el('section',{},el('h2',{},tx('Alle Schritte','All steps')),el('ol',{class:'steps'},items)),
    el('section',{},el('h2',{},tx('Typische Fehler','Common mistakes')),el('ul',{class:'faults'},m.mistakes.map(x=>el('li',{},text('strong',x.text),text('span',x.why)))),
      m.confirmed?null:el('p',{class:'note'},tx('Die Kommandos hat dein Segellehrer noch nicht bestätigt. Manche Schulen sagen sie etwas anders.','Your instructor has not confirmed the commands yet. Some schools word them a little differently.'))));
  return{title:m.title,pic,panel:[card,el('div',{class:'row two go'},back,next)],below};
}

/* ---------------------------------------------------------------- the page */
let data=null;
const manoeuvres=()=>data??=fetch('/sim/data/manoeuvres.json').then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).catch(e=>{data=null;throw e});
/** X = {app, el, ui, topics, simUrl, current}: current() says whether this page is still the one asked for. */
export async function open(X,id){
  ({el,ui}=X);const i=Math.max(0,CHAPTERS.findIndex(c=>c.id===id)),c=CHAPTERS[i];let v;
  if(c.man){const d=await manoeuvres(),list=Array.isArray(d.manoeuvres)?d.manoeuvres:Object.values(d.manoeuvres);if(!X.current())return;v=manoeuvre(list.find(m=>m.id===c.man),d.commands)}
  else v={title:c.title,...{wind,kurse:courses,trimm:trim}[c.id]()};
  const after=CHAPTERS[i+1],topic=X.topics.find(t=>t.sim===c.sim);
  X.app.replaceChildren(el('div',{class:'wrap basics'},
    el('nav',{class:'chaps','aria-label':tx('Segeln lernen in 2D','Learn to sail in 2D')},CHAPTERS.map((x,n)=>el('a',{href:'#/2d/'+x.id,'aria-current':x===c?'page':null},el('b',{},String(n+1)),name(x.tab)))),
    el('div',{class:'lesson'},el('div',{class:'intro'},text('h1',v.title),c.lead?text('p',c.lead):null),v.pic,
      el('div',{class:'panel'},v.panel,el('div',{class:'on'},
        el('a',{class:'btn',href:X.simUrl('lektion/'+c.sim)},tx('Im Simulator üben','Practise in the simulator')),
        after?el('a',{class:'btn'+(c.man?'':' main'),href:'#/2d/'+after.id},tx('Weiter: ','Next: ')+name(after.tab)):el('a',{class:'btn',href:'#/learn'+(topic?'/'+topic.id:'')},tx('Fragen dazu','Questions about this'))))),
    v.below||''));
}
