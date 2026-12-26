// Parts of the boats: choose a boat, turn, zoom, tap a part, compare the boats, and an optional test.
// The models are in models/, the texts in data/boat.json. Address: #/boat/<boat>/<part> or #/boat/vergleich.
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const MODELS={yacht:()=>import('./models/yacht.js').then(m=>m.createYacht()),jolle:()=>import('./models/jolle.js').then(m=>m.createJolle()),opti:()=>import('./models/opti.js').then(m=>m.createOpti())};
const BIG=new Set(['rumpf','spiegel','bugspiegel','deck','aufbau','cockpit','grosssegel','fock']); // a small part next to the finger wins over these
const HARBOUR=new Set(['fender','vorleine','achterleine','vorspring','achterspring']);          // only there when moored
const ONE=new Set(['klampe','wantenspanner','puetting']);                                      // several along the deck: zoom to one place
const UNDER=new Set(['kiel','ruder','propeller','schwert']);
const CMP='vergleich';
const st={boat:'yacht',compare:false,group:'segel',sel:null,sails:true,harbour:false,board:true,names:true,test:null,auto:false}; // kept in memory only
let D,byId,boatOf,X,ui,el,view,root,panel,stage;

// language: German at /, English at /en (German name beside the English one), English with Turkish help at /tr
let lang='de';
const t=(de,en)=>lang==='de'?de:en;
const boatName=b=>lang==='de'?b.de:b.en;
const bare=x=>x.replace(/ \(.*/,'');
const title=p=>lang==='en'?p.en:p.de,titleLang=()=>lang==='en'?'en':'de';
const names=p=>lang==='de'?'':lang==='en'?p.de:[ui.en&&p.en,ui.tr&&p.tr].filter(Boolean).join(' · ');
const helps=p=>lang==='de'?[el('p',{},p.help.de)]:[lang==='en'||ui.en?el('p',{},p.help.en):null,lang==='tr'&&ui.tr?el('p',{lang:'tr'},p.help.tr):null].filter(Boolean);
const small=p=>{const n=names(p);return n?el('small',lang==='en'?{lang:'de'}:{},n):null};
const boat=()=>boatOf.get(st.boat),has=id=>boat().parts.includes(id);
const load=fetch(new URL('data/boat.json',import.meta.url)).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(d=>{D=d;byId=new Map(d.parts.map(p=>[p.id,p]));boatOf=new Map(d.boats.map(b=>[b.id,b]))});
const inGroup=g=>D.parts.filter(p=>p.group===g&&has(p.id));
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const calm=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;

// ---------------------------------------------------------------- the 3D view
function makeView(){
  const canvas=el('canvas',{tabindex:'0',role:'img','aria-label':t('3D-Boot. Pfeiltasten drehen es, Plus und Minus zoomen. Alle Teile stehen auch in der Liste.','3D boat. Arrow keys turn it, plus and minus zoom. Every part is also in the list.')}),labels=el('div',{class:'names'}),tip=el('div',{class:'tip',hidden:true});
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;
  const scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(32,1,.05,160),fleet=new Map();let cur=null,k=1;   // k: size next to the 9 m yacht
  scene.add(new THREE.HemisphereLight('#ffffff','#b9c6cc',2.5));
  const sun=new THREE.DirectionalLight('#fff6e6',2.5);sun.position.set(9,16,-7);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-9,right:9,top:9,bottom:-9,near:1,far:40});sun.shadow.bias=-.0005;sun.shadow.normalBias=.03;scene.add(sun);

  const dusk=matchMedia('(prefers-color-scheme:dark)');
  const water=new THREE.Mesh(new THREE.CircleGeometry(26,64).rotateX(-Math.PI/2),new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{c:{value:new THREE.Color()},a:{value:.5}},
    vertexShader:'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform vec3 c;uniform float a;varying vec3 p;void main(){float w=sin(p.x*1.7+sin(p.z*.9)*1.6)*sin(p.z*2.3+sin(p.x*.7)*1.9);float r=length(p.xz)/26.;gl_FragColor=vec4(c+.05*smoothstep(.75,1.,w),a*(1.-smoothstep(.35,1.,r)));\n#include <colorspace_fragment>\n}'}));
  water.renderOrder=5;scene.add(water);
  const tone=()=>{water.material.uniforms.c.value.set(dusk.matches?'#1d6283':'#58abcf');draw()};

  // arrows on the water for bow, stern, port, starboard, windward and leeward
  const compass=new THREE.Group(),arrows={};scene.add(compass);
  for(const[id,x,z,dx,dz,c]of[['bug',0,-6.7,0,-1,'#e3a21a'],['heck',0,6.9,0,1,'#e3a21a'],['backbord',-3.4,.6,-1,0,'#d6312b'],['steuerbord',3.4,.6,1,0,'#1f9a55'],['luv',4.3,-4.6,-.68,.73,'#2f6fb3'],['lee',-3.9,4.6,-.68,.73,'#2f6fb3']]){
    const s=new THREE.Shape();[[-.28,-.9],[.28,-.9],[.28,.15],[.65,.15],[0,1],[-.65,.15],[-.28,.15]].forEach(([a,b],i)=>i?s.lineTo(a,b):s.moveTo(a,b));
    const m=new THREE.Mesh(new THREE.ExtrudeGeometry(s,{depth:.06,bevelEnabled:false}).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color:c,roughness:.7}));
    m.position.set(x,.08,z);m.rotation.y=Math.atan2(-dx,-dz);m.userData.part=id;compass.add(m);arrows[id]=[m]}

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

  // boats are loaded when they are first needed; in the comparison they lie behind each other, the smallest last
  async function need(ids){for(const id of ids)if(!fleet.has(id)){const b=await MODELS[id]();b.group.userData.boat=id;b.group.visible=false;fleet.set(id,b);scene.add(b.group)}}
  let row=20;
  async function show3d(){
    const ids=st.compare?D.boats.map(b=>b.id):[st.boat];await need(ids);cur=fleet.get(st.boat);
    const gap=1.3;row=ids.reduce((a,i)=>a+fleet.get(i).dims.length+gap,-gap);let z=row/2;
    for(const[i,b]of fleet){b.group.visible=ids.includes(i)}
    for(const i of ids){const b=fleet.get(i);b.group.position.z=st.compare?z-b.dims.length/2:0;z-=b.dims.length+gap}
    k=st.compare?1:cur.dims.length/9.1;const s=st.compare?14:Math.max(2.6,9*k);Object.assign(sun.shadow.camera,{left:-s,right:s,top:s,bottom:-s});sun.shadow.camera.updateProjectionMatrix();sun.shadow.normalBias=.03*Math.max(.35,k);sun.shadow.bias=-.0005*Math.max(.3,k);
    compass.scale.setScalar(st.compare?1:Math.max(.3,k));ctl.minDistance=Math.max(.4,1.3*k);
  }
  const partsOf=id=>arrows[id]||cur.parts[id]||[];

  const seen=m=>{for(let o=m;o;o=o.parent)if(!o.visible)return false;return true};
  function refresh(){ // after sails, harbour or arrows change
    for(const b of fleet.values())if(b.group.visible){b.rig.set({main:st.sails?1:0,jibOut:st.sails?1:0,boom:st.sails?-.2:0,jib:-.2,side:-1,board:st.board?1:0});b.rig.harbour(st.harbour&&!st.compare)}
    compass.visible=!st.compare&&st.group==='richtung'&&!(st.test&&!st.test.ask);
    scene.updateMatrixWorld(true);pickable=[];scene.traverse(o=>{if(o.isMesh&&o!==water&&!o.userData.ghost&&seen(o))pickable.push(o)});
    renderer.shadowMap.needsUpdate=true;draw();
  }
  const ray=new THREE.Raycaster(),v2=new THREE.Vector2();
  const first=(x,y)=>{v2.set(x/W*2-1,1-y/H*2);ray.setFromCamera(v2,cam);const h=ray.intersectObjects(pickable,false)[0];return h&&(st.compare?owner(h.object):h.object.userData.part||'')};
  const owner=o=>{while(o&&!o.userData.boat)o=o.parent;return o?.userData.boat||''};
  function pick(x,y,reach,rings=2){ // the part under the finger, plus everything close to it
    const mid=first(x,y),near=new Set(mid?[mid]:[]);let best=mid&&!BIG.has(mid)?mid:null;if(st.compare&&mid)rings=0;
    for(let r=1;r<=rings;r++)for(let k=0;k<8;k++){const a=k*Math.PI/4+r*.4,p=first(x+Math.cos(a)*reach*r/rings,y+Math.sin(a)*reach*r/rings);if(p){near.add(p);if(!best&&!BIG.has(p))best=p}}
    return{part:best||mid||null,near};
  }
  let down=null;const local=e=>{const r=canvas.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]};
  canvas.addEventListener('pointerdown',e=>{down=down?{multi:true}:{x:e.clientX,y:e.clientY,id:e.pointerId}});
  canvas.addEventListener('pointerup',e=>{const d=down;down=null;if(!d||d.multi||Math.hypot(e.clientX-d.x,e.clientY-d.y)>7)return;tip.hidden=true;const hit=pick(...local(e),e.pointerType==='mouse'?7:18);if(hit.part||hit.near.size)tapped(hit)});
  canvas.addEventListener('pointercancel',()=>{down=null});
  canvas.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&!e.buttons){hoverXY=local(e);draw()}});
  canvas.addEventListener('pointerleave',()=>{hoverXY=null;tip.hidden=true});
  function hover(x,y){const p=pick(x,y,7,1).part;canvas.style.cursor=p?'pointer':'grab';tip.hidden=!p||!!st.test||p===st.sel||st.compare;if(!tip.hidden){tip.textContent=title(byId.get(p));tip.lang=titleLang();tip.style.transform=`translate(${Math.min(x+14,W-tip.offsetWidth-6)}px,${Math.max(6,y-34)}px)`}}
  canvas.addEventListener('keydown',e=>{const k={ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,-.14],ArrowDown:[0,.14]}[e.key];if(k){e.preventDefault();spin(...k)}else if('+=-'.includes(e.key)){e.preventDefault();zoom(e.key==='-'?1.3:1/1.3)}});

  // camera
  const fly=(T,S,ms=750)=>{const o=new THREE.Vector3().subVectors(cam.position,ctl.target),s=new THREE.Spherical().setFromVector3(o);S.phi=THREE.MathUtils.clamp(S.phi,.05,ctl.maxPolarAngle);S.radius=THREE.MathUtils.clamp(S.radius,ctl.minDistance,ctl.maxDistance);tween={t0:performance.now(),ms:calm()?1:ms,t:ctl.target.clone(),T:T.clone(),s,S};draw()};
  const cur3=()=>new THREE.Spherical().setFromVector3(new THREE.Vector3().subVectors(cam.position,ctl.target));
  const spin=(a,b)=>{const s=cur3();s.theta+=a;s.phi+=b;fly(ctl.target,s,200)};
  const zoom=f=>{const s=cur3();s.radius*=f;fly(ctl.target,s,250)};
  const dist=(r)=>r/Math.sin(cam.fov*Math.PI/360)/Math.min(1,W/H);
  const VIEW={side:[1.57,1.45],quarter:[2.08,1.32],front:[Math.PI,1.42],top:[1.57,.06],below:[2.2,1.86]};
  function frameOf(name){
    const[th,ph]=VIEW[name];
    if(st.compare)return[new THREE.Vector3(0,name==='top'?0:4.6,0),new THREE.Spherical(dist(Math.max(row/2+.4,8)),name==='quarter'?1.45:ph,name==='quarter'?1.5:th)];
    const d=cur.dims,low=name==='below'||name==='top',r=low?d.length*.525:Math.hypot((d.mast+d.draught)/2,d.length/2)*(W/H<.8?.78:.91);
    return[new THREE.Vector3(0,low?d.draught*.1:(d.mast-d.draught)*.475,0),new THREE.Spherical(dist(r),ph,th)];
  }
  const whole=(name='quarter',ms)=>{const[T,S]=frameOf(name);fly(T,S,ms)};
  function meshes(id){ // one good example of the part: the mainsail rather than the jib, the near side rather than both
    let m=partsOf(id).filter(seen);const under=g=>m.filter(o=>{for(let q=o;q;q=q.parent)if(q===g)return true;return false});
    if(!BIG.has(id)&&cur.rig.mainsail&&under(cur.rig.mainsail).length)m=under(cur.rig.mainsail);
    const c=m.map(o=>new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()));
    if(c.length>1&&c.every(p=>Math.abs(p.x)>.12*k)){const s=cam.position.x<0?-1:1,k=m.filter((o,i)=>c[i].x*s>0);if(k.length)m=k}
    if(ONE.has(id)&&m.length){const at=o=>new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()),a=at(m[0]);m=m.filter(o=>at(o).distanceTo(a)<.8*k)}
    return m;
  }
  const some=(m,n)=>{const p=m.geometry.attributes.position,out=[];for(let i=0;i<n;i++)out.push(new THREE.Vector3().fromBufferAttribute(p,Math.floor((i+.5)/n*p.count)).applyMatrix4(m.matrixWorld));return out};
  function focus(id){
    const ms=meshes(id);if(!ms.length)return;
    if(compass.visible&&byId.get(id).group==='richtung')return fly(new THREE.Vector3(0,1.5*k,0),new THREE.Spherical(dist(8.6*Math.max(.3,k)),.72,2.75));
    const box=new THREE.Box3();ms.forEach(m=>box.expandByObject(m));
    const c=box.getCenter(new THREE.Vector3()),r=box.getSize(new THREE.Vector3()).length()/2,R=dist(Math.max(r*1.12,1.05*Math.pow(k,.75)));
    // try directions round the part and take the one that hides least of it, close to where the user already is
    const pts=ms.length>5?ms.filter((_,i)=>i%Math.ceil(ms.length/5)===0).flatMap(m=>some(m,1)):ms.flatMap(m=>some(m,Math.ceil(5/ms.length)));
    const now=cur3(),low=UNDER.has(id),flat=byId.get(id).group==='segel',from=new THREE.Vector3(),dir=new THREE.Vector3(),mine=new Set(ms);let best=null; // flat: sails are shown from the side
    for(const phi of low?[1.62,1.45]:c.y>5*k?[1.5,1.75]:[1.25,.85,1.45])for(let i=0;i<10;i++){
      const th=i*Math.PI/5+.35;from.setFromSpherical(new THREE.Spherical(R,phi,th)).add(c);let hid=0;
      for(const p of pts){dir.subVectors(p,from);const d=dir.length();ray.set(from,dir.normalize());const h=ray.intersectObjects(pickable,false)[0];if(h&&h.distance<d-.05*k&&!mine.has(h.object))hid++}
      const a=Math.abs(Math.atan2(Math.sin(th-now.theta),Math.cos(th-now.theta))),score=hid/pts.length*4+a*.22+Math.abs(phi-1.25)*.3+(flat?1.4*(1-Math.abs(Math.sin(th))):0);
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
    for(const m of id?partsOf(id):[]){let g=null;if(!BIG.has(id)){g=new THREE.Mesh(m.geometry,through);g.renderOrder=9;g.userData.ghost=true;m.add(g)}lit.push([m,m.material,g]);m.material=BIG.has(id)?soft:hot}
    water.material.uniforms.a.value=UNDER.has(id)?.16:.5;draw();
  }

  // names on the boat
  let tags=[];
  function tag(){
    labels.replaceChildren();tags=[];if(st.test){draw();return}
    if(st.compare){for(const b of D.boats){const f=fleet.get(b.id),e=el('button',{tabindex:'-1',onclick:()=>pickBoat(b.id)},boatName(b));labels.append(e);tags.push({id:b.id,at:new THREE.Vector3(0,f.dims.mast+.9,f.group.position.z),b:e,mid:true})}draw();return}
    const list=st.names?inGroup(st.group).map(p=>p.id):[];if(st.sel&&!list.includes(st.sel))list.push(st.sel);
    for(const id of list){const ms=meshes(id);if(!ms.length)continue;const m=ms[ms.length>>1];let at;
      if(BIG.has(id)||compass.visible&&m.parent===compass)at=new THREE.Box3().setFromObject(ms[0]).getCenter(new THREE.Vector3());else{const p=m.geometry.attributes.position;at=new THREE.Vector3().fromBufferAttribute(p,Math.floor(p.count*(/liek$/.test(id)?.35:.5))).applyMatrix4(m.matrixWorld)}
      const b=el('button',{class:id===st.sel?'on':'',tabindex:'-1',lang:titleLang(),onclick:()=>select(id,true)},bare(title(byId.get(id))));labels.append(b);tags.push({id,at,b,w:0})}
    tags.sort((a,b)=>(b.id===st.sel)-(a.id===st.sel));draw();
  }
  const q=new THREE.Vector3();
  function place(){
    const used=[];
    for(const t of tags){q.copy(t.at).project(cam);const x=(q.x+1)/2*W,y=(1-q.y)/2*H;t.w||=t.b.offsetWidth;t.h||=t.b.offsetHeight;
      let ok=q.z<1&&x>4&&x<W-4&&y>4&&y<H-4;if(ok){const bx=Math.min(Math.max(t.mid?x-t.w/2:x+9,4),W-t.w-4),by=Math.min(Math.max(y-t.h/2,4),H-t.h-4),r=[bx-3,by-2,bx+t.w+3,by+t.h+2];
        const alt=[x-9-t.w,by],hit=r=>used.some(u=>r[0]<u[2]&&r[2]>u[0]&&r[1]<u[3]&&r[3]>u[1]);let px=bx,py=by,rr=r;
        if(hit(r)){px=alt[0];rr=[px-3,py-2,px+t.w+3,py+t.h+2];ok=px>4&&!hit(rr)}
        if(ok){used.push(rr);t.b.style.transform=`translate(${px}px,${py}px)`}}
      t.b.style.visibility=ok?'visible':'hidden'}
  }

  const size=()=>{const r=canvas.parentElement?.getBoundingClientRect();if(!r||!r.width)return;W=r.width;H=r.height;renderer.setSize(W,H,false);cam.aspect=W/H;grow.value=3*Math.tan(cam.fov*Math.PI/360)/H;cam.updateProjectionMatrix();draw()};
  new ResizeObserver(size).observe(canvas);
  canvas.addEventListener('webglcontextlost',e=>e.preventDefault());canvas.addEventListener('webglcontextrestored',()=>{renderer.shadowMap.needsUpdate=true;draw()});
  let begun=false;
  return{nodes:[canvas,labels,tip],show3d,refresh,focus,light,tag,whole,zoom,
    start(){live=true;size();tone();if(!begun){begun=true;const[T,S]=frameOf('quarter');cam.position.setFromSpherical(S).add(ctl.target.copy(T))}},
    stop(){live=false}};
}

// ---------------------------------------------------------------- choosing parts
const url=()=>history.replaceState(null,'','#/boat/'+(st.compare?CMP:st.boat+(st.sel?'/'+st.sel:'')));
function show(id){ // bring the boat into a state where this part exists
  const p=byId.get(id);st.group=p.group;
  if(HARBOUR.has(id)){st.auto||=!st.harbour;st.harbour=true;st.sails=false}else if(p.group==='segel'||p.group!=='hafen'&&st.auto){st.sails=true;st.harbour=st.auto=false}
  if(id==='schwert')st.board=true;
}
function select(id,move){
  if(st.test||st.compare)return;
  st.sel=id;show(id);url();
  view?.light(null);view?.refresh();view?.light(id);view?.tag();if(move)view?.focus(id);buttons();explore();
}
function tapped(hit){
  if(st.compare)return hit.part&&pickBoat(hit.part);
  if(!st.test)return hit.part&&select(hit.part);
  const q=st.test;if(!q.ask||q.kind!=='find'||q.done)return;
  if(hit.near.has(q.ask.id))return settle(true);
  if(hit.part){q.miss=true;q.said=hit.part;testPanel()}
}
// the part that does the same job on another boat
const twin=(id,b)=>{for(const[a,c]of D.same){if(a===id&&b.parts.includes(c))return c;if(c===id&&b.parts.includes(a))return a}return null};
function settleBoat(id,part){ // choose the boat and a part that exists on it
  st.compare=id===CMP;if(!st.compare)st.boat=id;st.test=null;
  const want=part??st.sel;st.sel=st.compare||!want?null:has(want)?want:twin(want,boat());
  if(st.harbour&&!has('fender')){st.harbour=st.auto=false;st.sails=true}
  if(st.sel)show(st.sel);else if(!inGroup(st.group).length)st.group='segel';
}
let turn=0;
async function pickBoat(id,part){
  const mine=++turn;view?.light(null);settleBoat(id,part);url();buttons();draw2d();
  if(!view)return;
  try{await view.show3d()}catch(e){console.warn('boat model not loaded',e);return}
  if(mine!==turn)return;
  view.refresh();view.light(st.sel);view.tag();if(st.sel)view.focus(st.sel);else view.whole();
}
const draw2d=()=>st.compare?comparePanel():explore();

// ---------------------------------------------------------------- panel
const video=key=>{const v=D.videos[key];return el('li',{},el('a',{href:'https://www.youtube.com/watch?v='+v.id,target:'_blank',rel:'noopener noreferrer',lang:'en'},v.title),el('small',{},[v.by,v.len,lang==='de'?'':v.note].filter(Boolean).join(' · ')))};
function others(p){ // where the part is on the other boats, or what is there instead
  return D.boats.filter(b=>b.id!==st.boat).map(b=>{
    const same=b.parts.includes(p.id),alt=same?null:twin(p.id,b),q=alt&&byId.get(alt);
    return el('li',{},same||alt?el('button',{class:'link',onclick:()=>pickBoat(b.id,alt||p.id)},same?t(`${boatName(b)}: dort ansehen`,`${boatName(b)}: see it there`):[`${boatName(b)}: `,t('stattdessen ','instead ')+bare(title(q))]):el('span',{class:'soft'},t(`${boatName(b)}: gibt es dort nicht`,`${boatName(b)}: does not have one`)))});
}
function facts(p){
  const topic=id=>X.topics.find(x=>x.q.includes(id))?.id;
  const qs=p.q.map(id=>el('li',{},el('a',{href:`#/learn/${topic(id)}/${id}`,lang:lang==='en'?'en':'de'},X.text(id))));
  return[el('h2',{lang:titleLang()},title(p)),names(p)?el('p',{class:'alt',lang:lang==='en'?'de':null},names(p)):null,...helps(p),
    p.group==='richtung'?null:el('div',{},el('h3',{},t('Auf den anderen Booten','On the other boats')),el('ul',{class:'links'},others(p))),
    qs.length?el('div',{},el('h3',{},qs.length===1?t('Prüfungsfrage','Official question'):t('Prüfungsfragen','Official questions')),el('ul',{class:'links'},qs.slice(0,3)),qs.length>3?el('details',{},el('summary',{},t(`${qs.length-3} weitere`,`${qs.length-3} more`)),el('ul',{class:'links'},qs.slice(3))):null):null,
    el('div',{},el('h3',{},p.v.length===1?t('Video (auf Englisch)','Video in English'):t('Videos (auf Englisch)','Videos in English')),el('ul',{class:'links'},p.v.map(video)))];
}
const mobile=()=>matchMedia('(max-width:860px)').matches;
function explore(){
  const p=st.sel&&byId.get(st.sel),g=D.groups.find(x=>x.id===st.group),list=inGroup(st.group),all=D.parts.filter(x=>has(x.id)),i=p?all.indexOf(p):-1;
  const step=n=>select(all[(i+n+all.length)%all.length].id,true);
  const keep=panel.querySelector('.groups')?.scrollLeft||0;
  panel.replaceChildren(
    p?el('article',{class:'fact','aria-live':'polite'},facts(p),el('div',{class:'row'},el('button',{onclick:()=>step(-1)},t('Zurück','Back')),el('button',{class:'main',onclick:()=>step(1)},t('Nächstes Teil','Next part')))):el('p',{class:'hint'},t('Tippe ein Teil am Boot an oder wähle es aus der Liste. Ziehen dreht das Boot, Scrollen oder zwei Finger zoomen.','Tap a part of the boat, or choose one from the list. Drag to turn, pinch or scroll to zoom.')),
    el('section',{'aria-label':t('Alle Teile','All parts')},el('div',{class:'groups chips',role:'group','aria-label':t('Gruppen','Groups of parts')},D.groups.filter(x=>inGroup(x.id).length).map(x=>el('button',{'aria-pressed':String(x.id===st.group),onclick:()=>openGroup(x.id)},t(x.de,x.en)))),
      el('ul',{class:'parts'},list.map(x=>el('li',{},el('button',{'aria-pressed':String(x.id===st.sel),onclick:()=>{select(x.id,true);if(mobile())panel.scrollIntoView({block:'start',behavior:calm()?'auto':'smooth'})}},el('span',{lang:titleLang()},title(x)),small(x)))))));
  const gs=panel.querySelector('.groups');gs.scrollLeft=keep;const on=gs.querySelector('[aria-pressed=true]');if(on&&(on.offsetLeft-gs.offsetLeft<gs.scrollLeft||on.offsetLeft-gs.offsetLeft+on.offsetWidth>gs.scrollLeft+gs.clientWidth))gs.scrollLeft=on.offsetLeft-gs.offsetLeft-20;
}
function openGroup(g){
  st.group=g;st.sel=null;url();
  if(g==='hafen'&&has('fender')){st.auto||=!st.harbour;st.harbour=true;st.sails=false}else if(g==='segel'||st.auto){st.sails=true;st.harbour=st.auto=false}
  view?.light(null);view?.refresh();view?.tag();if(g==='richtung')view?.focus('bug');else view?.whole(g==='rumpf'?'below':g==='deck'&&st.boat!=='yacht'?'top':'quarter');buttons();explore();
}
function comparePanel(){
  const n=D.boats.length,cell=c=>t(c.de,c.en);
  panel.replaceChildren(el('p',{class:'hint'},t('Alle Boote im gleichen Maßstab. Tippe ein Boot an, um seine Teile zu sehen.','All boats at the same scale. Tap a boat to see its parts.')),
    el('table',{class:'versus'},
      el('thead',{},el('tr',{},D.boats.map(b=>el('th',{scope:'col'},el('button',{onclick:()=>pickBoat(b.id)},boatName(b)))))),
      D.rows.map(r=>el('tbody',{},el('tr',{},el('th',{colspan:n,scope:'rowgroup'},t(r.de,r.en))),el('tr',{},r.cells.map(c=>el('td',{},cell(c))))))));
}

// ---------------------------------------------------------------- optional test, no clock
const both=p=>[el('span',{lang:titleLang()},title(p)),small(p)];
function setup(){
  const s=st.test={ask:null,all:false,kind:'find'},g=D.groups.find(x=>x.id===st.group);
  st.sel=null;view?.light(null);view?.refresh();view?.tag();
  if(!view)s.kind='name';
  const pickOne=(label,items,key)=>{const box=el('div',{class:'row chips'},items.map(([v,n])=>el('button',{'aria-pressed':String(s[key]===v),onclick:e=>{s[key]=v;for(const b of box.children)b.setAttribute('aria-pressed',String(b===e.currentTarget))}},n)));return el('fieldset',{},el('legend',{},label),box)};
  panel.replaceChildren(el('h2',{},t('Teste mich','Test me')),el('p',{},t(`${boatName(boat())}, bis zu 10 Teile. Ohne Uhr.`,`${boatName(boat())}, up to 10 parts. No clock.`)),
    pickOne(t('Welche Teile?','Which parts?'),[[false,t(g.de,g.en)],[true,t('Alle Teile','All parts')]],'all'),
    view?pickOne(t('Wie?','How?'),[['find',t('Ich lese den Namen und tippe das Teil an','I read the name and tap the part')],['name',t('Ich sehe das Teil und wähle den Namen','I see the part and choose the name')]],'kind'):null,
    el('div',{class:'row'},el('button',{class:'main',onclick:()=>begin(shuffle(s.all?D.parts.filter(p=>has(p.id)):inGroup(st.group)).slice(0,10).map(p=>p.id),s.kind)},t('Start','Start')),el('button',{onclick:endTest},t('Zurück zu den Teilen','Back to the parts'))));
  buttons();
}
function begin(ids,kind){st.test={ids,kind,i:-1,right:[],again:[]};next()}
function next(){
  const q=st.test;q.i++;q.done=q.miss=false;q.said=null;
  if(q.i>=q.ids.length)return result();
  const id=q.ids[q.i],p=byId.get(id);q.ask={id};show(id);
  view?.light(null);view?.refresh();view?.tag();
  if(q.kind==='name'){const mates=inGroup(p.group).filter(x=>x.id!==id),pool=mates.length<3?[...mates,...shuffle(D.parts.filter(x=>has(x.id)&&x.group!==p.group&&x.group!=='richtung'))]:shuffle(mates);q.opts=shuffle([p,...pool.slice(0,3)]).map(x=>x.id);view?.light(id);view?.focus(id)}
  else if(p.group==='richtung')view?.focus('bug');else view?.whole(UNDER.has(id)?'below':'quarter');
  buttons();testPanel();
}
function settle(ok,chosen){
  const q=st.test;q.done=true;q.chosen=chosen;q.clean=ok&&!q.miss;(q.clean?q.right:q.again).push(q.ask.id);q.ok=ok;
  view?.light(q.ask.id);if(q.kind==='find'&&!ok)view?.focus(q.ask.id);testPanel();
}
function testPanel(){
  const q=st.test,p=byId.get(q.ask.id),out=[el('p',{class:'n'},t(`Teil ${q.i+1} von ${q.ids.length}`,`Part ${q.i+1} of ${q.ids.length}`))];
  if(q.kind==='find'){
    out.push(el('h2',{lang:titleLang()},title(p)));if(lang==='en')out.push(el('p',{class:'alt',lang:'de'},p.de));
    if(!q.done){const w=q.said&&byId.get(q.said);
      out.push(el('p',{},t('Tippe dieses Teil am Boot an. Du kannst drehen und zoomen.','Tap this part on the boat. Turn and zoom as you like.')),el('p',{class:'say'+(w?' nope':''),'aria-live':'polite'},w?[t('Das ist: ','That is: '),el('b',{lang:titleLang()},title(w)),names(w)?` (${names(w)})`:'',t('. Versuch es noch einmal.','. Try again.')]:''),el('div',{class:'row'},el('button',{onclick:()=>settle(false)},t('Zeig es mir','Show me'))))}
  }else{
    out.push(el('h2',{},t('Wie heißt das rosa Teil?','What is the pink part called?')),el('ul',{class:'opts'},q.opts.map(id=>el('li',{},el('button',{class:'opt'+(q.done?id===q.ask.id?' ok':id===q.chosen?' no':'':''),disabled:q.done&&id!==q.ask.id&&id!==q.chosen,onclick:()=>{if(!q.done)settle(id===q.ask.id,id)}},el('span',{},el('span',{lang:titleLang()},title(byId.get(id))),lang==='en'?small(byId.get(id)):null,q.done?el('span',{class:'tag'},id===q.ask.id?t('Richtige Antwort','Right answer'):id===q.chosen?t('Deine Antwort','Your answer'):''):null))))));
  }
  if(q.done)out.push(q.kind==='find'?el('p',{class:'say '+(q.ok?'yes':''),'aria-live':'polite'},q.ok?t('Richtig.','Right.'):t('Hier ist es, in Rosa.','Here it is, in pink.')):'',lang==='tr'&&names(p)?el('p',{class:'alt'},names(p)):'',...helps(p),el('div',{class:'row'},el('button',{class:'main',onclick:next},q.i<q.ids.length-1?t('Weiter','Next'):t('Ergebnis ansehen','See the result'))));
  out.push(el('button',{class:'quiet',onclick:endTest},t('Test beenden','Stop the test')));
  panel.replaceChildren(...out);if(q.done)panel.querySelector('.main').focus({preventScroll:true});
}
function result(){
  const q=st.test;q.ask=null;view?.light(null);view?.whole();
  panel.replaceChildren(el('h2',{class:'res'},t(`${q.right.length} von ${q.ids.length} richtig`,`${q.right.length} of ${q.ids.length} right`)),el('p',{},q.again.length?t('Sieh dir diese noch einmal an:','Look at these again:'):t('Alles beim ersten Versuch richtig.','All right on the first try.')),
    el('ul',{class:'parts'},q.again.map(id=>el('li',{},el('button',{onclick:()=>{st.test=null;select(id,true)}},both(byId.get(id)))))),
    el('div',{class:'row'},q.again.length?el('button',{class:'main',onclick:()=>begin(shuffle(q.again),q.kind)},t('Diese noch einmal','Try those again')):null,el('button',{onclick:setup},t('Neuer Test','New test')),el('button',{onclick:endTest},t('Zurück zu den Teilen','Back to the parts'))));
}
function endTest(){st.test=null;view?.light(null);view?.refresh();view?.tag();buttons();explore()}

// ---------------------------------------------------------------- page
let toggles,testBtn,tabs;
function buttons(){
  const set=(b,on)=>b.setAttribute('aria-pressed',String(on));
  for(const b of tabs.children)set(b,b.dataset.boat===(st.compare?CMP:st.boat));
  testBtn.hidden=!!st.test||st.compare;stage.classList.toggle('comparing',st.compare);
  if(!toggles)return;
  set(toggles.sails,st.sails);set(toggles.harbour,st.harbour);set(toggles.names,st.names);set(toggles.board,!st.board);
  toggles.names.hidden=!!st.test||st.compare;toggles.harbour.hidden=st.compare||!has('fender');toggles.board.hidden=st.compare||!has('schwert');
}
export async function open(x){
  X=x;ui=x.ui;el=x.el;await load;if(!x.current())return;
  lang=typeof SITE==='undefined'||SITE.turkish?'tr':SITE.lang==='en'?'en':'de';
  if(!view&&view!==null)try{view=makeView()}catch(e){console.warn('3D view not available',e);view=null}
  const[,,a,b]=location.hash.split('/').map(decodeURIComponent),old=st.test,was=[st.boat,st.compare,st.sel].join();
  if(a===CMP||boatOf.has(a))settleBoat(a,byId.has(b)?b:'');else if(byId.has(a))settleBoat(has(a)?st.boat:D.boats.find(q=>q.parts.includes(a)).id,a); // #/boat/<part> is the older form
  if(old&&[st.boat,st.compare,st.sel].join()===was)st.test=old;
  const flip=(key,fix)=>()=>{st[key]=!st[key];st.auto=false;fix?.();view.light(null);view.refresh();view.light(st.sel||st.test?.kind==='name'&&st.test.ask?.id||null);view.tag();buttons()};
  const chip=(s,f)=>el('button',{onclick:f},s);
  tabs=el('div',{class:'boats chips',role:'group','aria-label':t('Boot wählen','Choose a boat')},[...D.boats.map(q=>[q.id,boatName(q)]),[CMP,t('Vergleich','Compare')]].map(([id,n])=>el('button',{'data-boat':id,onclick:()=>pickBoat(id)},n)));
  if(view){
    toggles={sails:chip(t('Segel oben','Sails up'),flip('sails',()=>{if(st.sails)st.harbour=false})),harbour:chip(t('Im Hafen','In harbour'),flip('harbour',()=>{if(st.harbour)st.sails=false})),board:chip(t('Schwert hoch','Board up'),flip('board')),names:chip(t('Namen','Names'),flip('names'))};
    stage=el('div',{class:'boatstage'},view.nodes,
      el('div',{class:'zoom'},el('button',{'aria-label':t('Näher','Zoom in'),onclick:()=>view.zoom(.7)},'+'),el('button',{'aria-label':t('Weiter weg','Zoom out'),onclick:()=>view.zoom(1.43)},'−'),el('button',{class:'all',onclick:()=>view.whole()},t('Alles','All'))),
      el('div',{class:'looks',role:'group','aria-label':t('Ansicht','Look from')},[[t('Seite','Side'),'side'],[t('Vorn','Front'),'front'],[t('Oben','Top'),'top'],[t('Unten','Below'),'below']].map(([n,v])=>chip(n,()=>view.whole(v)))),
      el('div',{class:'flips chips',role:'group','aria-label':t('Anzeigen','Show')},Object.values(toggles)));
  }else{toggles=null;stage=el('p',{class:'say nope'},t('Dieser Browser kann die Boote nicht in 3D zeigen. Namen, Erklärungen und Videos gehen trotzdem.','This browser cannot show the boats in 3D. The names, explanations and videos still work.'))}
  testBtn=el('button',{onclick:setup},t('Teste mich','Test me'));
  panel=el('div',{class:'boatpanel'});
  root=el('div',{class:'boat'},tabs,stage,el('div',{class:'boatside'},el('div',{class:'bar'},el('div',{},el('h1',{},t('Boote und ihre Teile','Boats and their parts'))),testBtn),panel,
    el('p',{class:'fine'},t('Typische Boote, dein Prüfungsboot kann anders sein. Namen und Erklärungen hat noch kein Segellehrer geprüft. Die Videos öffnen sich auf YouTube.','Typical boats; your exam boat can differ. Names and explanations have not been checked by an instructor yet. Videos open on YouTube.'))));
  x.app.replaceChildren(root);
  if(st.test?.ask)testPanel();else{st.test=null;draw2d()}
  buttons();
  if(view){
    const mine=++turn;try{await view.show3d()}catch(e){console.warn('boat model not loaded',e);return}
    if(mine!==turn||!x.current())return;
    view.start();view.refresh();view.light(null);const lit=st.test?.ask?st.test.kind==='name'||st.test.done?st.test.ask.id:null:st.sel;view.light(lit);view.tag();
    if(st.compare||!st.sel&&!st.test)view.whole('quarter',1);else if(st.sel&&b||byId.has(a))view.focus(st.sel);
  }
}
export function close(){turn++;view?.stop()}
