'use strict';
// Exercises to tap and turn, shown above the official answer. Our own drawings, not part of the catalogue.
// EXERCISES maps a question id to its exercise. Play.make(id,done) returns the element; done() reveals the answer.
const Play=(()=>{
const rad=d=>d*Math.PI/180, dir=h=>[Math.sin(rad(h)),-Math.cos(rad(h))];   // 0 = up, clockwise, y points down
const norm=a=>((a%360)+540)%360-180, pick=a=>a[Math.floor(Math.random()*a.length)], between=(a,b)=>a+Math.random()*(b-a);
const still=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const node=(tag,props={},...kids)=>{const e=document.createElement(tag);for(const[k,v]of Object.entries(props))k.startsWith('on')?e.addEventListener(k.slice(2),v):e.setAttribute(k,v);e.append(...kids.filter(Boolean));return e};
// Only fixed strings and numbers from this file go into the SVG markup.
const picture=(w,h,label)=>{const d=node('div',{class:'stage',style:`--r:${(w/h).toFixed(3)}`});d.innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="group" aria-label="${label}"></svg>`;return[d,d.firstChild]};
const {tx}=SITE, nm=(de,en)=>SITE.turkish?de:tx(de,en);   // nm: names on the drawings, German at / and /tr
let langs=()=>[true,false,false];
const words=([en,tr,de])=>{const[e,t,d]=langs(),out=[];if(d)return[node('p',{},de)];if(e||!t)out.push(node('p',{},en));if(t)out.push(node('p',{lang:'tr'},tr));return out};
const task=t=>node('div',{class:'task'},...words(t));
const arrow=(x1,y1,x2,y2,c,w=4)=>{const L=Math.hypot(x2-x1,y2-y1);if(L<3)return'';const a=Math.atan2(y2-y1,x2-x1)*180/Math.PI,k=Math.min(13,L*.6);return`<g transform="translate(${x1} ${y1}) rotate(${a})" fill="${c}"><path d="M0 ${-w/2}H${L-k+1}V${w/2}H0Z"/><path d="M${L-k} ${-k*.6}L${L} 0L${L-k} ${k*.6}Z"/></g>`};
const windArrow=W=>{const[x,y]=dir(W);return arrow(40+x*22,38+y*22,40-x*22,38-y*22,'var(--wind)',7)+'<text class="lab" x="40" y="82" fill="var(--wind)">Wind</text>'};

/* Boat from above, bow up before turning. wind = where the wind comes from; boom = angle off the centreline. */
function boat(kind,h,wind,boom,flap){
  const hull='<path d="M0-30C13-14 14 8 10 24H-10C-14 8-13-14 0-30Z" fill="#fff" stroke="#12313f" stroke-width="2"/>';
  let s=hull;
  if(kind==='motor')s+='<rect x="-6" y="-7" width="12" height="17" rx="2" fill="#5f7f8e"/><path d="M-5-10H5L6-6H-6Z" fill="#12313f"/>';
  if(kind==='fish')s='<path d="M-9 26L-24 58M9 26L24 58M-24 58H24" fill="none" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="3 3"/>'+hull+'<rect x="-7" y="-14" width="14" height="12" rx="2" fill="#2d6f55"/><path d="M-5 4H5L0 11ZM-5 18H5L0 11Z" fill="#12313f"/>';
  if(kind==='sail'||kind==='cone'){
    const r=norm(wind-h),side=r>0?-1:1,b=rad(boom??Math.min(85,Math.max(12,Math.abs(r)*.75-22)));
    const line=(x,y,L)=>{const ex=x+side*L*Math.sin(b),ey=y+L*Math.cos(b),k=flap?0:side*L*.16,mx=(x+ex)/2+k*Math.cos(b),my=(y+ey)/2-k*Math.sin(b);
      return flap?`<path d="M${x} ${y}l${(ex-x)*.25+3} ${(ey-y)*.25}l${(ex-x)*.25-6} ${(ey-y)*.25}l${(ex-x)*.25+6} ${(ey-y)*.25}L${ex} ${ey}"/>`:`<path d="M${x} ${y}Q${mx} ${my} ${ex} ${ey}"/>`};
    s+=`<g fill="none" stroke="var(--sail)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${line(0,-9,31)}${line(0,-28,17)}</g><circle cy="-9" r="2.6" fill="#12313f"/>`;
  }
  if(kind==='cone')s+='<path d="M-6-26H6L0-15Z" fill="#12313f" stroke="#fff"/>';
  return`<g transform="rotate(${h})">${s}</g>`;
}

/* 1. Tap the boat that must give way. Every "Another one" is a new situation with the same rule. */
const NAME={sail:['sailing boat','yelkenli','das Segelboot'],cone:['sailing boat with a black cone','siyah konili yelkenli','das Segelboot mit schwarzem Kegel'],motor:['motorboat','motorlu tekne','das Motorboot'],fish:['fishing vessel','balıkçı teknesi','der Fischer']};
const D=112, SPEED=235;
function situation(rule){
  for(;;){
    const W=15*Math.floor(Math.random()*24),s=pick([-1,1]);let a,b,yields;
    const sail=(r,kind='sail')=>({kind,h:norm(W-r)});
    if(rule==='tacks'||rule==='cone-sail'){a=sail(-between(48,95));b=sail(between(48,95),rule==='tacks'?'sail':'cone');yields=rule==='tacks'?a:b}
    if(rule==='windward'){const r=between(48,85);a=sail(s*r);b=sail(s*(r+between(40,58)))}
    if(rule==='motors'){a={kind:'motor',h:between(-180,180)};b={kind:'motor',h:norm(a.h-between(60,115))};yields=a}
    if(rule==='cone-motor'){a={kind:'motor',h:between(-180,180)};b={kind:'cone',h:norm(a.h+between(60,115))};yields=b}
    if(rule==='sail-motor'||rule==='sail-fish'){a=sail(s*between(48,130));b={kind:rule==='sail-motor'?'motor':'fish',h:norm(a.h+pick([-1,1])*between(60,115))};yields=rule==='sail-motor'?b:a}
    if(rule==='overtake'){a={kind:'motor',h:between(-180,180)};b={kind:pick(['motor','sail']),h:a.h};if(b.kind==='sail'){const r=Math.abs(norm(W-b.h));if(r<65||r>140)continue}yields=b}
    const diff=Math.abs(norm(a.h-b.h));if(rule!=='overtake'&&(diff<35||diff>125))continue;
    for(const o of[a,b]){const[x,y]=dir(o.h),d=rule==='overtake'?(o===b?D:12):D;o.x=180-x*d;o.y=150-y*d;o.v=rule==='overtake'&&o===a?.3:1}
    if(rule==='windward'){const[x,y]=dir(W),up=o=>o.x*x+o.y*y;yields=up(a)>up(b)?a:b}
    const keeps=yields===a?b:a;
    const [px,py]=dir(yields.h+90),turn=rule==='overtake'?s*34:Math.sign((keeps.x-yields.x)*px+(keeps.y-yields.y)*py)*(rule==='windward'?62:52);
    const sails=o=>o.kind==='sail';   // no turning through the wind on the way
    if(sails(yields)&&[.5,1].some(k=>Math.abs(norm(W-yields.h-turn*k))<42||Math.sign(norm(W-yields.h-turn*k))!==Math.sign(norm(W-yields.h))))continue;
    if(yields.kind==='cone'&&Math.abs(norm(W-yields.h))<48)continue;
    const order=Math.random()<.5?[a,b]:[b,a];order[0].name='A';order[1].name='B';
    return{W,boats:order,yields,keeps,turn,windy:order.some(o=>o.kind!=='motor'&&o.kind!=='fish')};
  }
}
function track(o,turn){ // positions over time; the boat that gives way turns early, then comes back
  const N=90,out=[];let x=o.x,y=o.y;const ease=t=>Math.min(1,Math.max(0,t)),bend=t=>turn*(ease((t-.06)/.14)-ease((t-.6)/.2));
  for(let i=0;i<=N;i++){const h=o.h+bend(i/N);out.push([x,y,h]);const[dx,dy]=dir(h);x+=dx*SPEED*o.v/N;y+=dy*SPEED*o.v/N}
  return out;
}
function giveWay(rule,done){
  const box=node('div',{class:'play'}),[stage,svg]=picture(360,300,tx('Zwei Boote auf Kollisionskurs, von oben gesehen','Two boats on a collision course, seen from above')),say=node('div',{class:'say','aria-live':'polite'}),again=node('button',{type:'button',onclick:()=>fresh()},tx('Noch einmal','Another one'));
  box.append(task(['Tap the boat that must give way.','Yol vermesi gereken tekneye dokun.','Tippe das Boot an, das ausweichen muss.']),stage,say,node('div',{class:'row'},again));
  let run=0;
  function fresh(){
    const s=situation(rule),paths=new Map(s.boats.map(o=>[o,track(o,o===s.yields?s.turn:0)]));let chosen=null;const me=++run;
    say.replaceChildren();
    const draw=i=>{
      svg.innerHTML='<rect width="360" height="300" fill="var(--deep)"/>'+(s.windy?windArrow(s.W):'')+s.boats.map(o=>{const p=paths.get(o),[x,y,h]=p[i],[dx,dy]=dir(o.h);
        const mark=chosen?(o===s.yields?'var(--okline)':o===chosen?'var(--noline)':''):'';
        const [lx,ly]=dir(o.h+90),other=s.boats.find(b=>b!==o),k=(o.x-other.x)*lx+(o.y-other.y)*ly<0?-1:1;   // name on the side away from the other boat
        return`<path d="M${o.x} ${o.y}L${o.x+dx*(rule==='overtake'?60:D)} ${o.y+dy*(rule==='overtake'?60:D)}" stroke="var(--line)" stroke-width="2" stroke-dasharray="6 6"/>`+(i?`<path d="M${p.slice(0,i+1).map(q=>q[0].toFixed(1)+' '+q[1].toFixed(1)).join('L')}" fill="none" stroke="${mark||'var(--soft)'}" stroke-width="2.5"/>`:'')
          +`<g class="hit" data-n="${o.name}" ${chosen?'':`role="button" tabindex="0" aria-label="${o.name}, ${tx(NAME[o.kind][2],NAME[o.kind][0])}"`} transform="translate(${x} ${y})"><circle r="38" fill="${mark||'var(--mid)'}" fill-opacity="${mark?.25:.75}"/>${boat(o.kind,h,s.W)}</g><text class="lab" x="${x+lx*29*k}" y="${y+ly*29*k+5}">${o.name}</text>`}).join('');
    };
    const choose=n=>{if(chosen)return;chosen=s.boats.find(o=>o.name===n);const g=s.yields,k=s.keeps,ok=chosen===g;
      const how=rule==='overtake'?[`keeps clear of ${k.name}`,`${k.name} teknesinden açık durur`,`hält sich von ${k.name} frei`]:[`turns and passes behind ${k.name}`,`dönüp ${k.name} teknesinin arkasından geçer`,`dreht ab und fährt hinter ${k.name} vorbei`];
      say.replaceChildren(...words(ok?[`Right. ${g.name}, the ${NAME[g.kind][0]}, ${how[0]}.`,`Doğru. ${g.name} (${NAME[g.kind][1]}) ${how[1]}.`,`Richtig. ${g.name}, ${NAME[g.kind][2]}, ${how[2]}.`]:[`Not this one. ${g.name}, the ${NAME[g.kind][0]}, must give way: it ${how[0]}.`,`Bu değil. ${g.name} (${NAME[g.kind][1]}) yol verir: ${how[1]}.`,`Nicht dieses. ${g.name}, ${NAME[g.kind][2]}, muss ausweichen: Es ${how[2]}.`]));
      say.className='say '+(ok?'yes':'nope');done();
      if(still())return draw(70);
      const t0=performance.now();const step=t=>{if(me!==run||!svg.isConnected)return;const i=Math.min(90,Math.floor((t-t0)/42));draw(Math.max(0,i));if(i<90)requestAnimationFrame(step)};requestAnimationFrame(step)};
    svg.onclick=e=>{const g=e.target.closest('.hit');if(g)choose(g.dataset.n)};
    svg.onkeydown=e=>{const g=e.target.closest('.hit');if(g&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choose(g.dataset.n)}};
    draw(0);
  }
  fresh();return box;
}

/* 2. Tap the windward or leeward side. */
function windSide(want,done){
  const box=node('div',{class:'play'}),[stage,svg]=picture(360,300,tx('Ein Boot und der Wind, von oben gesehen','A boat and the wind, seen from above')),say=node('div',{class:'say','aria-live':'polite'});
  const de={luv:'Luvseite',lee:'Leeseite'},en=SITE.turkish?de:{luv:'windward side',lee:'leeward side'},LUV=nm('Luv','Windward'),LEE=nm('Lee','Leeward');
  box.append(task([`Tap the ${en[want]} of the boat.`,`Teknenin ${de[want]} tarafına dokun.`,`Tippe auf die ${de[want]} des Bootes.`]),stage,say,node('div',{class:'row'},node('button',{type:'button',onclick:()=>fresh()},tx('Noch einmal','Another one'))));
  function fresh(){
    const W=15*Math.floor(Math.random()*24),h=W-pick([-1,1])*between(50,125),windSd=norm(W-h)>0?1:-1;let hit=0;say.replaceChildren();say.className='say';
    const draw=()=>{const half=sd=>{const right=(windSd===sd)===(want==='luv'),fill=hit?(right?'var(--okline)':sd===hit?'var(--noline)':'var(--mid)'):'var(--mid)';
      return`<path class="hit" data-n="${sd}" ${hit?'':`role="button" tabindex="0" aria-label="${sd>0?tx('Steuerbordseite','Starboard side'):tx('Backbordseite','Port side')}"`} d="M0-105A105 105 0 0 ${sd>0?1:0} 0 105Z" transform="translate(${sd*4} 0)" fill="${fill}" fill-opacity="${hit&&fill!=='var(--mid)'?.35:1}"/>`};
      const[x,y]=dir(h+90),name=sd=>{const n=sd===windSd?LUV:LEE;return hit?`<text class="lab big" x="${205+x*sd*66}" y="${157+y*sd*66}">${n}</text>`:''};
      svg.innerHTML=`<rect width="360" height="300" fill="var(--deep)"/>${windArrow(W)}<g transform="translate(205 150) rotate(${h})">${half(-1)}${half(1)}</g><g transform="translate(205 150) scale(2)" pointer-events="none">${boat('sail',h,W)}</g>${name(1)}${name(-1)}`};
    const choose=sd=>{if(hit)return;hit=sd;const ok=(sd===windSd)===(want==='luv');draw();
      say.replaceChildren(...words(ok?[`Right. ${LUV} is where the wind comes from, ${LEE.toLowerCase()} is where it goes. The boom hangs over the ${LEE.toLowerCase()} side.`,'Doğru. Luv rüzgârın geldiği, Lee gittiği taraftır. Bumba Lee tarafındadır.','Richtig. In Luv kommt der Wind an, nach Lee weht er weg. Der Baum steht auf der Leeseite.']:[`The other side. ${LUV} is where the wind comes from, ${LEE.toLowerCase()} is where it goes. The boom hangs over the ${LEE.toLowerCase()} side.`,'Diğer taraf. Luv rüzgârın geldiği, Lee gittiği taraftır. Bumba Lee tarafındadır.','Die andere Seite. In Luv kommt der Wind an, nach Lee weht er weg. Der Baum steht auf der Leeseite.']));say.className='say '+(ok?'yes':'nope');done()};
    svg.onclick=e=>{const g=e.target.closest('.hit');if(g)choose(+g.dataset.n)};
    svg.onkeydown=e=>{const g=e.target.closest('.hit');if(g&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choose(+g.dataset.n)}};
    draw();
  }
  fresh();return box;
}

/* 3. Switch on the lights a vessel must show. */
const LAMPS={top:[170,34,'#fff7c2','Topplicht','masthead'],r1:[170,64,'#ff4a3d','Rundumlicht rot, oben','all-round red, upper'],r2:[170,90,'#ff4a3d','Rundumlicht rot, unten','all-round red, lower'],
  red:[222,112,'#ff4a3d','Seitenlicht rot','port sidelight'],green:[262,112,'#35d07f','Seitenlicht grün','starboard sidelight'],stern:[42,126,'#fff7c2','Hecklicht','stern light'],white:[312,92,'#fff7c2','Rundumlicht weiß','all-round white']};
function lights(want,ship,ask,done){
  const on=new Set(),box=node('div',{class:'play'}),[stage,svg]=picture(360,190,tx('Ein Fahrzeug bei Nacht','A vessel at night')),say=node('div',{class:'say','aria-live':'polite'}),chips=node('div',{class:'row lamps',role:'group','aria-label':tx('Lichter','Lights')});
  const draw=()=>{svg.innerHTML='<rect width="360" height="190" fill="#071722"/><path d="M0 158H360V190H0Z" fill="#0d2c3e"/>'
    +(ship?'<path d="M24 134H330L306 166H44Z" fill="#35505e"/><path d="M190 134V98H290V134ZM60 134V118H150V134Z" fill="#4a6877"/><path d="M168 134V26H172V134Z" fill="#6d8b99"/>':'<path d="M28 136H332C318 154 300 164 280 166H56C42 160 32 150 28 136Z" fill="#35505e"/><path d="M168 136V24H172V136Z" fill="#6d8b99"/><path d="M164 34V126H58Z" fill="#26404d"/><path d="M176 40L318 132H190Z" fill="#26404d"/>')
    +Object.entries(LAMPS).map(([k,[x,y,c]])=>`<g class="hit" data-n="${k}"><circle cx="${x}" cy="${y}" r="15" fill="${c}" fill-opacity="${on.has(k)?.4:0}"/><circle cx="${x}" cy="${y}" r="7" fill="${on.has(k)?c:'#071722'}" stroke="${c}" stroke-width="2" stroke-opacity="${on.has(k)?1:.6}"/></g>`).join('');
    for(const b of chips.children)b.setAttribute('aria-pressed',String(on.has(b.dataset.n)))};
  const flip=k=>{on.has(k)?on.delete(k):on.add(k);say.replaceChildren();say.className='say';draw()};
  chips.append(...Object.entries(LAMPS).map(([k,[,,c,de,en]])=>node('button',{type:'button','data-n':k,onclick:()=>flip(k)},node('i',{style:`background:${c}`,'aria-hidden':'true'}),SITE.turkish?node('span',{},node('span',{lang:'de'},de),node('small',{},en)):node('span',{},tx(de,en[0].toUpperCase()+en.slice(1))))));
  svg.onclick=e=>{const g=e.target.closest('.hit');if(g)flip(g.dataset.n)};
  const check=()=>{const miss=want.filter(k=>!on.has(k)).length,extra=[...on].filter(k=>!want.includes(k)).length;
    if(!miss&&!extra){say.replaceChildren(...words(['Right, that is the full set.','Doğru, takım tamam.','Richtig, das sind alle.']));say.className='say yes';done()}
    else{const en=[miss&&`${miss} missing`,extra&&`${extra} too many`].filter(Boolean).join(', '),tr=[miss&&`${miss} eksik`,extra&&`${extra} fazla`].filter(Boolean).join(', ');say.replaceChildren(...words([`Not yet: ${en}.`,`Henüz değil: ${tr}.`,`Noch nicht: ${[miss&&`${miss} ${miss>1?'fehlen':'fehlt'}`,extra&&`${extra} zu viel`].filter(Boolean).join(', ')}.`]));say.className='say nope'}};
  box.append(task(ask),stage,chips,node('div',{class:'row'},node('button',{type:'button',class:'main',onclick:check},tx('Lichter prüfen','Check the lights')),node('button',{type:'button',onclick:()=>{on.clear();say.replaceChildren();draw()}},tx('Alle aus','All off'))),say);
  draw();return box;
}

/* 4. Walk round a boat at night and see which lights show. */
function walkRound(){
  const box=node('div',{class:'play'}),[stage,svg]=picture(360,322,tx('Lichtsektoren eines Motorboots und was du von deinem Platz aus siehst','Light sectors of a motorboat, and what you see from your place')),say=node('div',{class:'say','aria-live':'polite'}),range=node('input',{type:'range',min:-180,max:180,step:5,value:60,'aria-label':tx('Dein Platz rund um das Boot','Your place around the boat'),oninput:()=>draw()});
  const wedge=(a,b,r,c,o)=>{const[x1,y1]=dir(a),[x2,y2]=dir(b);return`<path d="M180 112L${180+x1*r} ${112+y1*r}A${r} ${r} 0 ${b-a>180?1:0} 1 ${180+x2*r} ${112+y2*r}Z" fill="${c}" fill-opacity="${o}"/>`};
  function draw(){
    const a=+range.value,abs=Math.abs(a),top=abs<=112.5,stern=abs>=112.5,green=a>=0&&a<=112.5,red=a<=0&&a>=-112.5,[x,y]=dir(a),ahead=Math.sin(rad(a));
    const spot=(X,Y,c)=>`<circle cx="${X}" cy="${Y}" r="13" fill="${c}" fill-opacity=".35"/><circle cx="${X}" cy="${Y}" r="6" fill="${c}"/>`;
    // the viewer looks at the boat: its bow points to the right when you stand on its starboard side
    const fwd=ahead*46,sb=-Math.cos(rad(a))*16;
    svg.innerHTML=`<rect width="360" height="322" fill="var(--deep)"/>${wedge(-112.5,112.5,92,'#f2c200',top?.45:.15)}${wedge(112.5,247.5,92,'#7d99a6',stern?.6:.2)}${wedge(-112.5,112.5,66,'var(--deep)',1)}${wedge(-112.5,0,66,'#e0392c',red?.9:.35)}${wedge(0,112.5,66,'#1f9a55',green?.9:.35)}<g transform="translate(180 112)">${boat('motor',0,0)}</g>
      <text class="lab" x="180" y="38">${nm('Topplicht','Masthead light')} 225°</text><text class="lab" x="180" y="192">${nm('Hecklicht','Stern light')} 135°</text><g class="hit"><circle cx="${180+x*101}" cy="${112+y*101}" r="24" fill="transparent"/><circle cx="${180+x*101}" cy="${112+y*101}" r="10" fill="var(--wind)" stroke="var(--deep)" stroke-width="2"/></g>
      <rect x="20" y="226" width="320" height="86" rx="8" fill="#071722"/><path d="M${180-50*Math.abs(ahead)-18} 288H${180+50*Math.abs(ahead)+18}L${180+42*Math.abs(ahead)+12} 300H${180-42*Math.abs(ahead)-12}Z" fill="#1b3543"/>${top?spot(180+fwd*.2,244,'#fff7c2'):''}${stern?spot(180-fwd,280,'#fff7c2'):''}${green?spot(180+fwd*.5+sb,272,'#35d07f'):''}${red?spot(180+fwd*.5-sb,272,'#ff4a3d'):''}`;
    const see=[top&&['white masthead light','beyaz silyon','weißes Topplicht'],red&&['red','kırmızı','Rot'],green&&['green','yeşil','Grün'],stern&&['white stern light','beyaz pupa feneri','weißes Hecklicht']].filter(Boolean);
    const move=a===0?['It is coming straight at you.','Doğruca sana geliyor.','Es kommt genau auf dich zu.']:abs===180?['You are right behind it.','Tam arkasındasın.','Du bist genau dahinter.']:ahead>0?['Its bow points to your right.','Pruvası sağını gösteriyor.','Der Bug zeigt nach rechts.']:['Its bow points to your left.','Pruvası solunu gösteriyor.','Der Bug zeigt nach links.'];
    say.replaceChildren(...words([`You see: ${see.map(s=>s[0]).join(' + ')}. ${move[0]}`,`Gördüğün: ${see.map(s=>s[1]).join(' + ')}. ${move[1]}`,`Du siehst: ${see.map(s=>s[2]).join(' + ')}. ${move[2]}`]));
  }
  const to=e=>{const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;const q=p.matrixTransform(svg.getScreenCTM().inverse());range.value=Math.round(Math.atan2(q.x-180,112-q.y)*180/Math.PI/5)*5;draw()};
  let held=false;svg.addEventListener('pointerdown',e=>{if(!e.target.closest('.hit'))return;held=true;svg.setPointerCapture(e.pointerId);e.preventDefault()});svg.addEventListener('pointermove',e=>held&&to(e));for(const n of['pointerup','pointercancel'])svg.addEventListener(n,()=>held=false);
  box.append(task(['It is night. Move the pink dot round the motorboat and see which lights you get.','Gece. Pembe noktayı motorlu teknenin etrafında gezdir, hangi ışıkları gördüğüne bak.','Es ist Nacht. Schieb den pinken Punkt um das Motorboot und schau, welche Lichter du siehst.']),stage,range,say);draw();return box;
}

/* 5. Turn the boat and watch sails and winds. Simplified numbers for a true wind of 10 knots. */
const mix=(t,x)=>{for(let i=1;i<t.length;i++)if(x<=t[i][0]){const[a,b]=t[i-1],[c,d]=t[i];return b+(d-b)*(x-a)/(c-a)}return t.at(-1)[1]};
const boatSpeed=r=>mix([[0,0],[38,0],[45,4.5],[60,5.5],[90,6],[135,5.5],[180,4.5]],Math.abs(r));
function apparent(h){const[x,y]=dir(h),v=boatSpeed(h),ax=-x*v,ay=10-y*v;return{v,ax,ay,force:Math.hypot(ax,ay),from:Math.atan2(-ax,ay)*180/Math.PI}}
function windLab(start,ask){
  const box=node('div',{class:'play'}),[stage,svg]=picture(360,270,tx('Ein Segelboot und die Winde, die es spürt','A sailing boat and the winds it feels')),say=node('div',{class:'say','aria-live':'polite'}),range=node('input',{type:'range',min:-180,max:180,step:5,value:start,'aria-label':tx('Boot drehen','Turn the boat'),oninput:()=>draw()});
  const key=(c,de,en,name,sub)=>node('li',{},node('i',{style:`background:${c}`}),node('span',{},nm(de,name)),SITE.turkish||SITE.lang==='en'?node('small',{},SITE.turkish?en:sub):node('small',{},{'Fahrtwind':'durch die eigene Fahrt','Scheinbarer Wind':'den spürst du an Bord'}[de]||''));
  function draw(){
    const h=+range.value,r=Math.abs(h),a=apparent(h),ra=Math.abs(norm(a.from-h)),dead=r<40,[x,y]=dir(h),k=6.6,ox=278,oy=62,tx=ox,ty=oy+10*k,fx=tx-x*a.v*k,fy=ty-y*a.v*k,flat=Math.abs(x)<.15?9:0;
    const [fxw,fyw]=dir(a.from);
    svg.innerHTML=`<rect width="360" height="270" fill="var(--deep)"/><g opacity=".3">${[30,80,130,180].map(X=>arrow(X,8,X,36,'var(--ink)',3)).join('')}</g>
      <g transform="translate(112 152) scale(1.75)">${boat('sail',h,dead?h+(h||1):a.from,dead?r:Math.min(85,Math.max(9,ra-20)),dead)}</g>
      ${arrow(112+fxw*92,152+fyw*92,112+fxw*56,152+fyw*56,'var(--wind)',6)}
      ${arrow(ox,oy,tx,ty,'var(--ink)',4)}${arrow(tx+flat,ty,fx+flat,fy,'var(--windboat)',4)}${arrow(ox-flat,oy,fx-flat,fy,'var(--wind)',5)}
      <text class="lab" x="278" y="230">${nm('Wahrer Wind','True wind')} 10 kn</text><text class="lab" x="278" y="252" fill="var(--wind)">${nm('Scheinbarer','Apparent')} ${a.force.toFixed(0)} kn</text>`;
    const K=(de,en,tr)=>[SITE.turkish?`${de} (${en})`:en[0].toUpperCase()+en.slice(1),`${de} (${tr})`,de];
    const course=dead?['Head to wind: the sails flap and the boat stops','Im Wind: yelkenler çırpınır, tekne durur','Im Wind: Die Segel killen und das Boot bleibt stehen']:r<65?K('Amwindkurs','close-hauled','orsa'):r<=110?K('Halbwindkurs','beam reach','apaz'):r<165?K('Raumschotkurs','broad reach','geniş apaz'):K('Vorwindkurs','running','pupa');
    const side=r===0||r===180?['','','']:h<0?[', wind from starboard',', rüzgâr sancaktan',', Wind von Steuerbord']:[', wind from port',', rüzgâr iskeleden',', Wind von Backbord'];
    say.replaceChildren(...words([`${course[0]}${side[0]}.`,`${course[1]}${side[1]}.`,`${course[2]}${side[2]}.`]));
  }
  box.append(task(ask),stage,node('label',{class:'turn'},node('span',{},tx('Boot drehen','Turn the boat')),range),say,node('ul',{class:'key'},key('var(--ink)','Wahrer Wind','true wind','True wind',''),key('var(--windboat)','Fahrtwind','from your own speed','Headwind','from your own speed'),key('var(--wind)','Scheinbarer Wind','what you feel on board','Apparent wind','what you feel on board')),node('p',{class:'note'},tx('Vereinfachte Zahlen.','Simplified numbers.')));
  draw();return box;
}

/* 6. Pull in and ease the mainsheet on a beam reach. */
function sheet(){
  const box=node('div',{class:'play'}),[stage,svg]=picture(360,230,tx('Ein Segelboot von oben und von hinten','A sailing boat from above and from behind')),say=node('div',{class:'say','aria-live':'polite'}),range=node('input',{type:'range',min:10,max:80,step:2,value:40,'aria-label':tx('Großschot, von dicht bis gefiert','Mainsheet, from tight to eased'),oninput:()=>draw()});
  function draw(){
    const b=+range.value,speed=mix([[10,45],[40,100],[62,15],[80,8]],b),heel=mix([[10,32],[40,17],[62,3],[80,1]],b),flap=b>=62;
    const bar=(y,n,v)=>`<text class="lab" x="20" y="${y}" style="text-anchor:start">${n}</text><rect x="20" y="${y+7}" width="150" height="9" rx="4" fill="var(--mid)"/><rect x="20" y="${y+7}" width="${1.5*v}" height="9" rx="4" fill="var(--wind)"/>`;
    svg.innerHTML=`<rect width="360" height="230" fill="var(--deep)"/><g opacity=".3">${[40,95,150].map(X=>arrow(X,6,X,32,'var(--ink)',3)).join('')}</g><g transform="translate(95 84) scale(1.6)">${boat('sail',90,0,b,flap)}</g>${bar(170,tx('Fahrt','Speed'),speed)}${bar(204,tx('Krängung','Heel'),heel*3)}
      <path d="M200 150H345" stroke="var(--line)" stroke-width="2"/><g transform="translate(272 148) rotate(${heel})"><path d="M-30-10H30C26 10 14 18 0 18S-26 10-30-10Z" fill="#fff" stroke="#12313f" stroke-width="2"/><path d="M0-10V-105" stroke="var(--ink)" stroke-width="3"/><path d="M0-100Q${6+b*.35}-50 ${6+b*.5}-18H0Z" fill="var(--sail)" fill-opacity=".8"/></g><text class="lab" x="272" y="200">${tx('Von hinten','From behind')}</text>`;
    say.replaceChildren(...words(b<30?['Too tight: more heel, less speed.','Fazla kasılı: yatma artar, hız düşer.','Zu dicht: mehr Krängung, weniger Fahrt.']:b<=48?['Good trim: just stops flapping, full speed.','İyi ayar: çırpınma yeni bitti, tam hız.','Gut getrimmt: Das Segel killt gerade nicht mehr, volle Fahrt.']:flap?['Too loose: the sail flaps and pulls no more.','Fazla boş: yelken çırpınır (killt), çekmez.','Zu lose: Das Segel killt und zieht nicht mehr.']:['Eased a lot: it starts to lose power.','Çok laçka: gücünü kaybetmeye başlar.','Weit gefiert: Das Segel verliert Kraft.']));
  }
  box.append(task(['Beam reach. Move the slider to pull the mainsail in and let it out.','Halbwindkurs. Kaydırıcıyla ana yelkeni kas ve laçka et.','Halbwindkurs. Hol das Großsegel mit dem Regler dicht und fier es wieder.']),stage,node('label',{class:'turn'},node('span',{},SITE.turkish?'Dicht (tight)':tx('Dicht','Tight')),range,node('span',{},SITE.turkish?'Gefiert (eased)':tx('Gefiert','Eased'))),say,node('p',{class:'note'},tx('Vereinfachte Zahlen.','Simplified numbers.')));draw();return box;
}

const way=rule=>done=>giveWay(rule,done), lamps=(want,ship,...ask)=>done=>lights(want.split(' '),ship,ask,done), lab=(start,...ask)=>()=>windLab(start,ask);
const EXERCISES={
  'basis-8':d=>windSide('luv',d),'basis-9':d=>windSide('lee',d),
  'segeln-275':lab(90,'Turn the boat. Which of the two winds does the pink arrow at the boat follow?','Tekneyi döndür. Teknedeki pembe ok hangi rüzgârı izliyor?','Dreh das Boot. Welchem Wind folgt der pinke Pfeil am Boot?'),
  'segeln-276':lab(60,'Turn the boat until the true and the apparent wind point the same way.','Gerçek ve zahiri rüzgâr aynı yönü gösterene kadar tekneyi döndür.','Dreh das Boot, bis wahrer und scheinbarer Wind in die gleiche Richtung zeigen.'),
  'segeln-277':lab(90,SITE.turkish?'Turn the boat to Vorwindkurs and watch the apparent wind get weaker.':'Turn the boat until it runs before the wind and watch the apparent wind get weaker.','Tekneyi Vorwindkurs yönüne döndür, zahiri rüzgârın azalmasını izle.','Dreh das Boot auf Vorwindkurs und schau, wie der scheinbare Wind schwächer wird.'),
  'segeln-278':lab(150,'Turn the boat towards the wind and watch the apparent wind get stronger.','Tekneyi rüzgâra doğru döndür, zahiri rüzgârın artmasını izle.','Dreh das Boot zum Wind hin und schau, wie der scheinbare Wind stärker wird.'),
  'segeln-279':lab(45,SITE.turkish?'Compare the apparent wind on Amwindkurs and on Raumschotkurs.':'Compare the apparent wind close-hauled and on a broad reach.','Amwindkurs ve Raumschotkurs üzerindeki zahiri rüzgârı karşılaştır.','Vergleiche den scheinbaren Wind auf Amwindkurs und auf Raumschotkurs.'),
  'segeln-285':()=>sheet(),
  'basis-15':way('motors'),'see-126':way('windward'),'see-128':way('sail-motor'),'see-132':way('sail-fish'),'see-137':way('overtake'),'binnen-143':way('cone-sail'),'binnen-144':way('tacks'),'binnen-182':way('cone-motor'),
  'basis-11':()=>walkRound(),'binnen-138':()=>walkRound(),
  'basis-13':lamps('top red green stern',false,'The engine is running. Switch on the lights for this sailing boat.','Motor çalışıyor. Bu yelkenlinin fenerlerini yak.','Der Motor läuft. Schalte die Lichter dieses Segelboots ein.'),
  'see-95':lamps('red green stern',true,'This vessel is being towed. Switch on its lights.','Bu gemi yedekte çekiliyor. Fenerlerini yak.','Dieses Fahrzeug wird geschleppt. Schalte seine Lichter ein.'),
  'see-113':lamps('red green stern',false,'Under sail only, no engine. Switch on the lights.','Yalnız yelkenle, motorsuz. Fenerleri yak.','Nur unter Segeln, ohne Motor. Schalte die Lichter ein.'),
  'see-100':lamps('r1 r2',true,'Not under command and not moving through the water. Switch on the lights.','Kumanda altında değil, su üzerinde yol yapmıyor. Fenerleri yak.','Manövrierunfähig und ohne Fahrt durchs Wasser. Schalte die Lichter ein.'),
  'see-101':lamps('r1 r2 red green stern',true,'Not under command, but still moving through the water. Switch on the lights.','Kumanda altında değil ama su üzerinde yol yapıyor. Fenerleri yak.','Manövrierunfähig, aber mit Fahrt durchs Wasser. Schalte die Lichter ein.'),
  'see-114':lamps('white',true,'At anchor, shorter than 50 m. Switch on the light.','Demirde, 50 metreden kısa. Feneri yak.','Vor Anker, kürzer als 50 m. Schalte das Licht ein.'),
};
return{ids:Object.keys(EXERCISES),has:id=>id in EXERCISES,make:(id,done,on)=>{langs=on;return EXERCISES[id](done)},test:{situation,track,apparent}};
})();
