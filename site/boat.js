// Parts of the yacht: turn, zoom, tap a part, and an optional test. The model is models/yacht.js, the texts are data/boat.json.
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createYacht} from './models/yacht.js';

const BIG=new Set(['rumpf','spiegel','deck','aufbau','cockpit','grosssegel','fock']);          // a small part next to the finger wins over these
const HARBOUR=new Set(['fender','vorleine','achterleine','vorspring','achterspring']);          // only there when moored
const ONE=new Set(['klampe','wantenspanner']);                                                 // several along the deck: zoom to one place
const UNDER=new Set(['kiel','ruder','propeller']);
const st={group:'segel',sel:null,sails:true,harbour:false,names:true,test:null,auto:false};                  // kept in memory only
let D,byId,X,ui,el,view,root,panel,stage;

const load=fetch(new URL('data/boat.json',import.meta.url)).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(d=>{D=d;byId=new Map(d.parts.map(p=>[p.id,p]))});
const inGroup=g=>D.parts.filter(p=>p.group===g);
const names=p=>[ui.en&&p.en,ui.tr&&p.tr].filter(Boolean).join(' · ');
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const calm=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;

// ---------------------------------------------------------------- the 3D view
function makeView(){
  const canvas=el('canvas',{tabindex:'0',role:'img','aria-label':'3D yacht. Arrow keys turn it, plus and minus zoom. Every part is also in the list.'}),labels=el('div',{class:'names'}),tip=el('div',{class:'tip',hidden:true,lang:'de'});
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;
  const scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(32,1,.1,160),yacht=createYacht();scene.add(yacht.group);
  scene.add(new THREE.HemisphereLight('#ffffff','#b9c6cc',2.5));
  const sun=new THREE.DirectionalLight('#fff6e6',2.5);sun.position.set(9,16,-7);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-9,right:9,top:9,bottom:-9,near:1,far:40});sun.shadow.bias=-.0005;sun.shadow.normalBias=.03;scene.add(sun);

  const dusk=matchMedia('(prefers-color-scheme:dark)');
  const water=new THREE.Mesh(new THREE.CircleGeometry(26,64).rotateX(-Math.PI/2),new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{c:{value:new THREE.Color()},a:{value:.5}},
    vertexShader:'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform vec3 c;uniform float a;varying vec3 p;void main(){float w=sin(p.x*1.7+sin(p.z*.9)*1.6)*sin(p.z*2.3+sin(p.x*.7)*1.9);float r=length(p.xz)/26.;gl_FragColor=vec4(c+.05*smoothstep(.75,1.,w),a*(1.-smoothstep(.35,1.,r)));\n#include <colorspace_fragment>\n}'}));
  water.renderOrder=5;scene.add(water);
  const tone=()=>{water.material.uniforms.c.value.set(dusk.matches?'#1d6283':'#58abcf');draw()};

  // arrows on the water for bow, stern, port, starboard, windward and leeward
  const compass=new THREE.Group();scene.add(compass);
  for(const[id,x,z,dx,dz,c]of[['bug',0,-6.7,0,-1,'#e3a21a'],['heck',0,6.9,0,1,'#e3a21a'],['backbord',-3.4,.6,-1,0,'#d6312b'],['steuerbord',3.4,.6,1,0,'#1f9a55'],['luv',4.3,-4.6,-.68,.73,'#2f6fb3'],['lee',-3.9,4.6,-.68,.73,'#2f6fb3']]){
    const s=new THREE.Shape();[[-.28,-.9],[.28,-.9],[.28,.15],[.65,.15],[0,1],[-.65,.15],[-.28,.15]].forEach(([a,b],i)=>i?s.lineTo(a,b):s.moveTo(a,b));
    const m=new THREE.Mesh(new THREE.ExtrudeGeometry(s,{depth:.06,bevelEnabled:false}).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color:c,roughness:.7}));
    m.position.set(x,.08,z);m.rotation.y=Math.atan2(-dx,-dz);m.userData.part=id;compass.add(m);yacht.parts[id]=[m]}

  const ctl=new OrbitControls(cam,canvas);Object.assign(ctl,{enableDamping:true,dampingFactor:.12,minDistance:1.3,maxDistance:46,maxPolarAngle:Math.PI*.64,zoomSpeed:.9,rotateSpeed:.8});

  let queued=false,tween=null,pickable=[],W=1,H=1,hoverXY=null,live=false;
  const draw=()=>{if(!queued&&live){queued=true;requestAnimationFrame(frame)}};
  function frame(now){
    queued=false;if(!live)return;
    if(tween){const k=Math.min(1,(now-tween.t0)/tween.ms),e=1-Math.pow(1-k,3);
      ctl.target.lerpVectors(tween.t,tween.T,e);const s=tween.s,S=tween.S;let da=S.theta-s.theta;da=Math.atan2(Math.sin(da),Math.cos(da));
      cam.position.setFromSpherical(new THREE.Spherical(s.radius*Math.pow(S.radius/s.radius,e),s.phi+(S.phi-s.phi)*e,s.theta+da*e)).add(ctl.target);if(k===1)tween=null}
    const moving=ctl.update();
    if(hoverXY){hover(...hoverXY);hoverXY=null}
    renderer.render(scene,cam);place();if(moving||tween)draw();
  }
  ctl.addEventListener('change',draw);ctl.addEventListener('start',()=>{tween=null;tip.hidden=true});dusk.addEventListener('change',tone);

  const seen=m=>{for(let o=m;o;o=o.parent)if(!o.visible)return false;return true};
  function refresh(){ // after sails, harbour or arrows change
    yacht.rig.set({main:st.sails?1:0,jibOut:st.sails?1:0,boom:st.sails?-.2:0,jib:-.2,side:-1});yacht.rig.harbour(st.harbour);
    compass.visible=st.group==='richtung'&&!(st.test&&!st.test.ask);
    scene.updateMatrixWorld(true);pickable=[];scene.traverse(o=>{if(o.isMesh&&o!==water&&!o.userData.ghost&&seen(o))pickable.push(o)});
    renderer.shadowMap.needsUpdate=true;draw();
  }
  const ray=new THREE.Raycaster(),v2=new THREE.Vector2();
  const first=(x,y)=>{v2.set(x/W*2-1,1-y/H*2);ray.setFromCamera(v2,cam);const h=ray.intersectObjects(pickable,false)[0];return h&&(h.object.userData.part||'')};
  function pick(x,y,reach,rings=2){ // the part under the finger, plus everything close to it
    const mid=first(x,y),near=new Set(mid?[mid]:[]);let best=mid&&!BIG.has(mid)?mid:null;
    for(let r=1;r<=rings;r++)for(let k=0;k<8;k++){const a=k*Math.PI/4+r*.4,p=first(x+Math.cos(a)*reach*r/rings,y+Math.sin(a)*reach*r/rings);if(p){near.add(p);if(!best&&!BIG.has(p))best=p}}
    return{part:best||mid||null,near};
  }
  let down=null;const local=e=>{const r=canvas.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]};
  canvas.addEventListener('pointerdown',e=>{down=down?{multi:true}:{x:e.clientX,y:e.clientY,id:e.pointerId}});
  canvas.addEventListener('pointerup',e=>{const d=down;down=null;if(!d||d.multi||Math.hypot(e.clientX-d.x,e.clientY-d.y)>7)return;tip.hidden=true;const hit=pick(...local(e),e.pointerType==='mouse'?7:18);if(hit.part||hit.near.size)tapped(hit)});
  canvas.addEventListener('pointercancel',()=>{down=null});
  canvas.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&!e.buttons){hoverXY=local(e);draw()}});
  canvas.addEventListener('pointerleave',()=>{hoverXY=null;tip.hidden=true});
  function hover(x,y){const p=pick(x,y,7,1).part;canvas.style.cursor=p?'pointer':'grab';tip.hidden=!p||!!st.test||p===st.sel;if(!tip.hidden){tip.textContent=byId.get(p).de;tip.style.transform=`translate(${Math.min(x+14,W-tip.offsetWidth-6)}px,${Math.max(6,y-34)}px)`}}
  canvas.addEventListener('keydown',e=>{const k={ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,-.14],ArrowDown:[0,.14]}[e.key];if(k){e.preventDefault();spin(...k)}else if('+=-'.includes(e.key)){e.preventDefault();zoom(e.key==='-'?1.3:1/1.3)}});

  // camera
  const fly=(T,S,ms=750)=>{const o=new THREE.Vector3().subVectors(cam.position,ctl.target),s=new THREE.Spherical().setFromVector3(o);S.phi=THREE.MathUtils.clamp(S.phi,.05,ctl.maxPolarAngle);S.radius=THREE.MathUtils.clamp(S.radius,ctl.minDistance,ctl.maxDistance);tween={t0:performance.now(),ms:calm()?1:ms,t:ctl.target.clone(),T:T.clone(),s,S};draw()};
  const cur=()=>new THREE.Spherical().setFromVector3(new THREE.Vector3().subVectors(cam.position,ctl.target));
  const spin=(a,b)=>{const s=cur();s.theta+=a;s.phi+=b;fly(ctl.target,s,200)};
  const zoom=k=>{const s=cur();s.radius*=k;fly(ctl.target,s,250)};
  const dist=(r)=>r/Math.sin(cam.fov*Math.PI/360)/Math.min(1,W/H);
  const VIEW={side:[1.57,1.45],quarter:[2.08,1.32],front:[Math.PI,1.42],top:[1.57,.06],below:[2.2,1.86]};
  function whole(name='quarter'){const[th,ph]=VIEW[name],low=name==='below'||name==='top';fly(new THREE.Vector3(0,low?.2:5.3,0),new THREE.Spherical(name==='top'?dist(4.9):low?dist(4.7):W/H<.8?dist(6.6):dist(7.9),ph,th))}
  function meshes(id){ // one good example of the part: the mainsail rather than the jib, the near side rather than both
    let m=(yacht.parts[id]||[]).filter(seen);const under=g=>m.filter(o=>{for(let q=o;q;q=q.parent)if(q===g)return true;return false});
    if(!BIG.has(id)&&under(yacht.rig.mainsail).length)m=under(yacht.rig.mainsail);
    const c=m.map(o=>new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()));
    if(c.length>1&&c.every(p=>Math.abs(p.x)>.12)){const s=cam.position.x<0?-1:1,k=m.filter((o,i)=>c[i].x*s>0);if(k.length)m=k}
    if(ONE.has(id)&&m.length){const at=o=>new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()),a=at(m[0]);m=m.filter(o=>at(o).distanceTo(a)<.8)}
    return m;
  }
  const some=(m,n)=>{const p=m.geometry.attributes.position,out=[];for(let i=0;i<n;i++)out.push(new THREE.Vector3().fromBufferAttribute(p,Math.floor((i+.5)/n*p.count)).applyMatrix4(m.matrixWorld));return out};
  function focus(id){
    const ms=meshes(id);if(!ms.length)return;
    if(compass.visible&&byId.get(id).group==='richtung')return fly(new THREE.Vector3(0,1.5,0),new THREE.Spherical(dist(8.6),.72,2.75));
    const box=new THREE.Box3();ms.forEach(m=>box.expandByObject(m));
    const c=box.getCenter(new THREE.Vector3()),r=box.getSize(new THREE.Vector3()).length()/2,R=dist(Math.max(r*1.12,1.05));
    // try directions round the part and take the one that hides least of it, close to where the user already is
    const pts=ms.length>5?ms.filter((_,i)=>i%Math.ceil(ms.length/5)===0).flatMap(m=>some(m,1)):ms.flatMap(m=>some(m,Math.ceil(5/ms.length)));
    const now=cur(),low=UNDER.has(id),from=new THREE.Vector3(),dir=new THREE.Vector3(),mine=new Set(ms);let best=null;
    for(const phi of low?[1.62,1.45]:c.y>5?[1.5,1.75]:[1.25,.85,1.45])for(let k=0;k<10;k++){
      const th=k*Math.PI/5+.35;from.setFromSpherical(new THREE.Spherical(R,phi,th)).add(c);let hid=0;
      for(const p of pts){dir.subVectors(p,from);const d=dir.length();ray.set(from,dir.normalize());const h=ray.intersectObjects(pickable,false)[0];if(h&&h.distance<d-.05&&!mine.has(h.object))hid++}
      const a=Math.abs(Math.atan2(Math.sin(th-now.theta),Math.cos(th-now.theta))),score=hid/pts.length*4+a*.22+Math.abs(phi-1.25)*.3;
      if(!best||score<best.score)best={score,th,phi}}
    fly(c,new THREE.Spherical(R,best.phi,best.th));
  }

  // highlight: paint the part, and let it shine through whatever is in front
  const hot=new THREE.MeshStandardMaterial({color:'#e0218f',emissive:'#c0177a',emissiveIntensity:.45,roughness:.5,side:THREE.DoubleSide}),soft=new THREE.MeshStandardMaterial({color:'#f08cc6',emissive:'#c0177a',emissiveIntensity:.18,roughness:.6,side:THREE.DoubleSide}),
    through=new THREE.MeshBasicMaterial({color:'#e0218f',transparent:true,opacity:.6,depthTest:false,depthWrite:false}),grow={value:0};
  // the overlay is about 1.5 pixels wider on every side, so wires stay visible from far away
  through.onBeforeCompile=s=>{s.uniforms.grow=grow;s.vertexShader='uniform float grow;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed+=normal*grow*-(modelViewMatrix*vec4(position,1.)).z;')};
  let lit=[];
  function light(id){
    for(const[m,mat,g]of lit){m.material=mat;if(g)m.remove(g)}lit=[];
    for(const m of id&&yacht.parts[id]||[]){let g=null;if(!BIG.has(id)){g=new THREE.Mesh(m.geometry,through);g.renderOrder=9;g.userData.ghost=true;m.add(g)}lit.push([m,m.material,g]);m.material=BIG.has(id)?soft:hot}
    water.material.uniforms.a.value=UNDER.has(id)?.16:.5;draw();
  }

  // names on the boat
  let tags=[];
  function tag(){
    labels.replaceChildren();tags=[];if(st.test){draw();return}
    const list=st.names?inGroup(st.group).map(p=>p.id):[];if(st.sel&&!list.includes(st.sel))list.push(st.sel);
    for(const id of list){const ms=meshes(id);if(!ms.length)continue;const m=ms[ms.length>>1];let at;
      if(BIG.has(id)||compass.visible&&m.parent===compass)at=new THREE.Box3().setFromObject(ms[0]).getCenter(new THREE.Vector3());else{const p=m.geometry.attributes.position;at=new THREE.Vector3().fromBufferAttribute(p,Math.floor(p.count*(/liek$/.test(id)?.35:.5))).applyMatrix4(m.matrixWorld)}
      const b=el('button',{class:id===st.sel?'on':'',tabindex:'-1',lang:'de',onclick:()=>select(id,true)},byId.get(id).de.replace(/ \(.*/,''));labels.append(b);tags.push({id,at,b,w:0})}
    tags.sort((a,b)=>(b.id===st.sel)-(a.id===st.sel));draw();
  }
  const q=new THREE.Vector3();
  function place(){
    const used=[];
    for(const t of tags){q.copy(t.at).project(cam);const x=(q.x+1)/2*W,y=(1-q.y)/2*H;t.w||=t.b.offsetWidth;t.h||=t.b.offsetHeight;
      let ok=q.z<1&&x>4&&x<W-4&&y>4&&y<H-4;if(ok){const bx=Math.min(Math.max(x+9,4),W-t.w-4),by=Math.min(Math.max(y-t.h/2,4),H-t.h-4),r=[bx-3,by-2,bx+t.w+3,by+t.h+2];
        const alt=[x-9-t.w,by],hit=r=>used.some(u=>r[0]<u[2]&&r[2]>u[0]&&r[1]<u[3]&&r[3]>u[1]);let px=bx,py=by,rr=r;
        if(hit(r)){px=alt[0];rr=[px-3,py-2,px+t.w+3,py+t.h+2];ok=px>4&&!hit(rr)}
        if(ok){used.push(rr);t.b.style.transform=`translate(${px}px,${py}px)`}}
      t.b.style.visibility=ok?'visible':'hidden'}
  }

  const size=()=>{const r=canvas.parentElement?.getBoundingClientRect();if(!r||!r.width)return;W=r.width;H=r.height;renderer.setSize(W,H,false);cam.aspect=W/H;grow.value=3*Math.tan(cam.fov*Math.PI/360)/H;cam.updateProjectionMatrix();draw()};
  new ResizeObserver(size).observe(canvas);
  canvas.addEventListener('webglcontextlost',e=>e.preventDefault());canvas.addEventListener('webglcontextrestored',()=>{renderer.shadowMap.needsUpdate=true;draw()});
  let begun=false;
  return{nodes:[canvas,labels,tip],refresh,focus,light,tag,whole,zoom,
    start(){live=true;size();tone();if(!begun){begun=true;cam.position.setFromSpherical(new THREE.Spherical(W/H<.8?dist(6.6):dist(7.9),VIEW.quarter[1],VIEW.quarter[0])).add(ctl.target.set(0,5.3,0))}},
    stop(){live=false}};
}

// ---------------------------------------------------------------- choosing parts
function show(id){ // bring the boat into a state where this part exists
  const p=byId.get(id);st.group=p.group;
  if(HARBOUR.has(id)){st.auto||=!st.harbour;st.harbour=true;st.sails=false}else if(p.group==='segel'||p.group!=='hafen'&&st.auto){st.sails=true;st.harbour=st.auto=false}
}
function select(id,move){
  if(st.test)return;
  st.sel=id;show(id);history.replaceState(null,'','#/boat/'+id);
  view?.light(null);view?.refresh();view?.light(id);view?.tag();if(move)view?.focus(id);buttons();explore();
}
function tapped(hit){
  if(!st.test)return hit.part&&select(hit.part);
  const t=st.test;if(!t.ask||t.ask.kind!=='find'||t.done)return;
  if(hit.near.has(t.ask.id))return settle(true);
  if(hit.part){t.miss=true;t.said=hit.part;testPanel()}
}

// ---------------------------------------------------------------- panel
const video=k=>{const v=D.videos[k];return el('li',{},el('a',{href:'https://www.youtube.com/watch?v='+v.id,target:'_blank',rel:'noopener noreferrer'},v.title),el('small',{},[v.by,v.len,v.note].filter(Boolean).join(' · ')))};
function facts(p){
  const topic=id=>X.topics.find(t=>t.q.includes(id))?.id;
  const qs=p.q.map(id=>el('li',{},el('a',{href:`#/learn/${topic(id)}/${id}`,lang:'de'},X.text(id))));
  return[el('h2',{lang:'de'},p.de),names(p)?el('p',{class:'alt'},ui.en?el('span',{},p.en):null,ui.tr?el('span',{lang:'tr'},p.tr):null):null,
    ui.en?el('p',{},p.help[0]):null,ui.tr?el('p',{lang:'tr'},p.help[1]):null,
    qs.length?el('div',{},el('h3',{},qs.length===1?'Official question':'Official questions'),el('ul',{class:'links'},qs.slice(0,3)),qs.length>3?el('details',{},el('summary',{},`${qs.length-3} more`),el('ul',{class:'links'},qs.slice(3))):null):null,
    el('div',{},el('h3',{},p.v.length===1?'Video in English':'Videos in English'),el('ul',{class:'links'},p.v.map(video)))];
}
function explore(){
  const p=st.sel&&byId.get(st.sel),g=D.groups.find(x=>x.id===st.group),list=inGroup(st.group),i=p?D.parts.indexOf(p):-1;
  const step=n=>select(D.parts[(i+n+D.parts.length)%D.parts.length].id,true);
  const keep=panel.querySelector('.groups')?.scrollLeft||0;
  panel.replaceChildren(
    p?el('article',{class:'fact','aria-live':'polite'},facts(p),el('div',{class:'row'},el('button',{onclick:()=>step(-1)},'Back'),el('button',{class:'main',onclick:()=>step(1)},'Next part'))):el('p',{class:'hint'},'Tap a part of the yacht, or choose one from the list. Drag to turn, pinch or scroll to zoom.'),
    el('section',{'aria-label':'All parts'},el('div',{class:'groups chips',role:'group','aria-label':'Groups of parts'},D.groups.map(x=>el('button',{'aria-pressed':String(x.id===st.group),onclick:()=>openGroup(x.id)},x.en))),
      el('h3',{class:'gname',lang:'de'},g.de),
      el('ul',{class:'parts'},list.map(x=>el('li',{},el('button',{'aria-pressed':String(x.id===st.sel),onclick:()=>{select(x.id,true);if(matchMedia('(max-width:860px)').matches)panel.scrollIntoView({block:'start',behavior:calm()?'auto':'smooth'})}},el('span',{lang:'de'},x.de),names(x)?el('small',{},names(x)):null))))));
  const gs=panel.querySelector('.groups');gs.scrollLeft=keep;const on=gs.querySelector('[aria-pressed=true]');if(on.offsetLeft-gs.offsetLeft<gs.scrollLeft||on.offsetLeft-gs.offsetLeft+on.offsetWidth>gs.scrollLeft+gs.clientWidth)gs.scrollLeft=on.offsetLeft-gs.offsetLeft-20;
}
function openGroup(g){
  st.group=g;st.sel=null;history.replaceState(null,'','#/boat');if(g==='hafen'){st.auto||=!st.harbour;st.harbour=true;st.sails=false}else if(g==='segel'||st.auto){st.sails=true;st.harbour=st.auto=false}
  view?.light(null);view?.refresh();view?.tag();if(g==='richtung')view?.focus('bug');else view?.whole(g==='rumpf'?'below':'quarter');buttons();explore();
}

// ---------------------------------------------------------------- optional test, no clock
function setup(){
  const s=st.test={ask:null,all:false,kind:'find'},g=D.groups.find(x=>x.id===st.group);
  st.sel=null;view?.light(null);view?.tag();
  if(!view)s.kind='name';
  const pickOne=(label,items,key)=>{const box=el('div',{class:'row chips'},items.map(([v,n])=>el('button',{'aria-pressed':String(s[key]===v),onclick:e=>{s[key]=v;for(const b of box.children)b.setAttribute('aria-pressed',String(b===e.currentTarget))}},n)));return el('fieldset',{},el('legend',{},label),box)};
  panel.replaceChildren(el('h2',{},'Test me'),el('p',{},'Up to 10 parts. No clock.'),
    pickOne('Which parts?',[[false,g.en],[true,'All parts']],'all'),
    view?pickOne('How?',[['find','I read the name and tap the part'],['name','I see the part and choose the name']],'kind'):null,
    el('div',{class:'row'},el('button',{class:'main',onclick:()=>begin(shuffle(s.all?D.parts:inGroup(st.group)).slice(0,10).map(p=>p.id),s.kind)},'Start'),el('button',{onclick:endTest},'Back to the parts')));
  buttons();
}
function begin(ids,kind){st.test={ids,kind,i:-1,right:[],again:[]};next()}
function next(){
  const t=st.test;t.i++;t.done=t.miss=false;t.said=null;
  if(t.i>=t.ids.length)return result();
  const id=t.ids[t.i];t.ask={id,kind:t.kind};show(id);
  view?.light(null);view?.refresh();view?.tag();
  if(t.kind==='name'){const p=byId.get(id),others=shuffle(inGroup(p.group).filter(x=>x.id!==id)).slice(0,3);t.opts=shuffle([p,...others]).map(x=>x.id);view?.light(id);view?.focus(id)}
  else if(p0(id)==='richtung')view?.focus('bug');else view?.whole(UNDER.has(id)?'below':'quarter');
  buttons();testPanel();
}
const p0=id=>byId.get(id).group;
function settle(ok,chosen){
  const t=st.test;t.done=true;t.chosen=chosen;const clean=ok&&!t.miss;(clean?t.right:t.again).push(t.ask.id);t.clean=clean;t.ok=ok;
  view?.light(t.ask.id);if(t.kind==='find'&&!ok)view?.focus(t.ask.id);testPanel();
}
function testPanel(){
  const t=st.test,p=byId.get(t.ask.id),n=el('p',{class:'n'},`Part ${t.i+1} of ${t.ids.length}`),out=[n];
  if(t.kind==='find'){
    out.push(el('h2',{},el('span',{lang:'de'},p.de)));
    if(!t.done)out.push(el('p',{},'Tap this part on the yacht. Turn and zoom as you like.'),el('p',{class:'say'+(t.said?' nope':''),'aria-live':'polite'},t.said?['That is ',el('b',{lang:'de'},byId.get(t.said).de),names(byId.get(t.said))?` (${names(byId.get(t.said))})`:'','. Try again.']:''),el('div',{class:'row'},el('button',{onclick:()=>settle(false)},'Show me')));
  }else{
    out.push(el('h2',{},'What is the pink part called?'),el('ul',{class:'opts'},t.opts.map(id=>el('li',{},el('button',{class:'opt'+(t.done?id===t.ask.id?' ok':id===t.chosen?' no':'':''),disabled:t.done&&id!==t.ask.id&&id!==t.chosen,onclick:()=>{if(!t.done)settle(id===t.ask.id,id)}},el('span',{lang:'de'},byId.get(id).de,t.done?el('span',{class:'tag',lang:'en'},id===t.ask.id?'Right answer':id===t.chosen?'Your answer':''):null))))));
  }
  if(t.done)out.push(t.kind==='find'?el('p',{class:'say '+(t.ok?'yes':''),'aria-live':'polite'},t.ok?(t.clean?'Right.':'Right, that is it.'):'Here it is, in pink.'):'',names(p)?el('p',{class:'alt'},names(p)):'',ui.en?el('p',{},p.help[0]):'',ui.tr?el('p',{lang:'tr'},p.help[1]):'',el('div',{class:'row'},el('button',{class:'main',onclick:next},t.i<t.ids.length-1?'Next':'See the result')));
  out.push(el('button',{class:'quiet',onclick:endTest},'Stop the test'));
  panel.replaceChildren(...out);if(t.done)panel.querySelector('.main').focus({preventScroll:true});
}
function result(){
  const t=st.test;t.ask=null;view?.light(null);view?.whole();
  panel.replaceChildren(el('h2',{class:'res'},`${t.right.length} of ${t.ids.length} right`),el('p',{},t.again.length?'Look at these again:':'All right on the first try.'),
    el('ul',{class:'parts'},t.again.map(id=>el('li',{},el('button',{onclick:()=>{st.test=null;select(id,true)}},el('span',{lang:'de'},byId.get(id).de),names(byId.get(id))?el('small',{},names(byId.get(id))):null)))),
    el('div',{class:'row'},t.again.length?el('button',{class:'main',onclick:()=>begin(shuffle(t.again),t.kind)},'Try those again'):null,el('button',{onclick:setup},'New test'),el('button',{onclick:endTest},'Back to the parts')));
}
function endTest(){st.test=null;view?.light(null);view?.refresh();view?.tag();buttons();explore()}

// ---------------------------------------------------------------- page
let toggles,testBtn;
function buttons(){
  if(!toggles)return;const set=(b,on)=>b.setAttribute('aria-pressed',String(on));
  set(toggles.sails,st.sails);set(toggles.harbour,st.harbour);set(toggles.names,st.names);toggles.names.hidden=testBtn.hidden=!!st.test;
}
export async function open(x,partId){
  X=x;ui=x.ui;el=x.el;await load;if(!x.current())return;
  if(!view&&view!==null)try{view=makeView()}catch(e){console.warn('3D view not available',e);view=null}
  if(partId&&byId.has(partId)&&partId!==st.sel){st.test=null;st.sel=partId;show(partId)}
  const flip=(key,fix)=>()=>{st[key]=!st[key];st.auto=false;fix?.();const s=st.sel;view.light(null);view.refresh();view.light(s||st.test?.kind==='name'&&st.test.ask?.id||null);view.tag();buttons()};
  const chip=(t,f)=>el('button',{onclick:f},t);
  if(view){
    toggles={sails:chip('Sails up',flip('sails',()=>{if(st.sails)st.harbour=false})),harbour:chip('In harbour',flip('harbour',()=>{if(st.harbour)st.sails=false})),names:chip('Names',flip('names'))};
    stage=el('div',{class:'boatstage'},view.nodes,
      el('div',{class:'zoom'},el('button',{'aria-label':'Zoom in',onclick:()=>view.zoom(.7)},'+'),el('button',{'aria-label':'Zoom out',onclick:()=>view.zoom(1.43)},'−'),el('button',{class:'all',onclick:()=>view.whole()},'All')),
      el('div',{class:'looks',role:'group','aria-label':'Look from'},[['Side','side'],['Front','front'],['Top','top'],['Below','below']].map(([n,k])=>chip(n,()=>view.whole(k)))),
      el('div',{class:'flips chips',role:'group','aria-label':'Show'},Object.values(toggles)));
  }else{toggles=null;stage=el('p',{class:'say nope'},'This browser cannot show the 3D yacht. The names, explanations and videos below still work.')}
  testBtn=el('button',{onclick:setup},'Test me');
  panel=el('div',{class:'boatpanel'});
  root=el('div',{class:'boat'},stage,el('div',{class:'boatside'},el('div',{class:'bar'},el('div',{},el('h1',{},'Parts of the yacht')),testBtn),panel,
    el('p',{class:'fine'},'A typical keel yacht of about 9 metres. Your exam boat can differ. Names and explanations have not been checked by an instructor yet. Videos open on YouTube.')));
  x.app.replaceChildren(root);
  if(view){view.start();view.refresh();view.light(null);if(st.test?.kind==='name'&&st.test.ask)view.light(st.test.ask.id);else if(st.sel){view.light(st.sel);if(partId)view.focus(st.sel)}view.tag()}
  buttons();if(st.test?.ask)testPanel();else{st.test=null;buttons();explore();view?.tag()}
}
export function close(){view?.stop()}
