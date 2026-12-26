// A 9.1 m keel yacht for the parts trainer and the simulator. No DOM code.
// Outside: metres, y up, bow to -z, starboard +x, origin on the waterline at midships.
// Inside this file it is easier to think with x forward, y up, z to starboard; `frame` turns that round.
import * as THREE from 'three';

const {sin,cos,abs,sign,PI,min,max,pow}=Math;
const V=(x,y,z=0)=>new THREE.Vector3(x,y,z);
const lerp=(a,b,t)=>a+(b-a)*t;
const clamp=(x,a=0,b=1)=>min(b,max(a,x));
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)};

// ---- hull lines -------------------------------------------------------
const STERN=-4.5,BOW=4.6,LEN=BOW-STERN;
const T=x=>clamp((x-STERN)/LEN);
const beam=t=>t<.42?lerp(1.14,1.55,sin(t/.42*PI/2)):max(.015,1.55*(1-pow((t-.42)/.58,2.3)));
const sheer=t=>.98+.33*pow(max(0,(t-.3)/.7),2)+.05*pow(max(0,(.3-t)/.3),2);
const bottom=t=>-.52*pow(sin(PI*pow(t,.93)),.8)+.06*(1-t);
const deckY=(x,z=0)=>{const t=T(x),b=beam(t);return sheer(t)+.06*(1-pow(clamp(abs(z)/b),2))*clamp(b/.6)};
const side=(x,inset=.06)=>max(0,beam(T(x))-inset);
// ---- coachroof --------------------------------------------------------
const CA=-1.25,CF=2.4;
const cabW=x=>lerp(.98,.42,pow(clamp((x-CA)/(CF-CA)),1.7));
const cabH=x=>.5*pow(1-pow(clamp((x-CA)/(CF-CA)),2.6),.75)+.02;
const cab=(x,f,out=0)=>{const w=cabW(x)+out,h=cabH(x)+out,c=cos(f),s=sin(f);return V(x,deckY(x,cabW(x))-.05+(h+.05)*pow(abs(s),.42),w*sign(c)*pow(abs(c),.34))};
const roofY=(x,z=0)=>{const c=pow(clamp(abs(z)/cabW(x)),1/.34);return deckY(x,cabW(x))-.05+(cabH(x)+.05)*pow(1-c*c,.21)};
// ---- rig --------------------------------------------------------------
const MX=.6,TOP=12.6,GOOSE=V(.5,2.35),FOOT=2.5,HOIST=9.75,E=3.35;
const STAY0=V(4.52,1.3),STAY1=V(.68,11.2),onStay=t=>STAY0.clone().lerp(STAY1,t);

const M=(color,roughness=.6,metalness=0,more={})=>new THREE.MeshStandardMaterial({color,roughness,metalness,...more});
function gridGeo(nu,nv,f,closeU){ // f(u,v,target)
  const g=new THREE.BufferGeometry(),pos=new Float32Array((nu+1)*(nv+1)*3),uv=new Float32Array((nu+1)*(nv+1)*2),idx=[];
  for(let j=0,k=0;j<=nv;j++)for(let i=0;i<=nu;i++,k++){uv[2*k]=i/nu;uv[2*k+1]=j/nv;
    if(i<nu&&j<nv){const a=k,b=k+1,c=k+nu+1,d=c+1;idx.push(a,b,d,a,d,c)}}
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));g.setIndex(idx);
  g.userData.refresh=(fn=f)=>{for(let j=0,k=0;j<=nv;j++)for(let i=0;i<=nu;i++,k+=3){const p=fn(i/nu,j/nv);pos[k]=p.x;pos[k+1]=p.y;pos[k+2]=p.z}
    g.attributes.position.needsUpdate=true;g.computeVertexNormals();
    if(closeU){const n=g.attributes.normal;for(let j=0;j<=nv;j++){const a=j*(nu+1),b=a+nu;const x=n.getX(a)+n.getX(b),y=n.getY(a)+n.getY(b),z=n.getZ(a)+n.getZ(b),l=Math.hypot(x,y,z)||1;n.setXYZ(a,x/l,y/l,z/l);n.setXYZ(b,x/l,y/l,z/l)}}
    g.computeBoundingSphere();g.computeBoundingBox()};
  g.userData.refresh();return g;
}
// a tube along f(t); the same function can be refreshed when the sail moves
function tubeGeo(f,r,seg=24,sides=6){
  const a=V(0,0),d=V(0,0),n=V(0,0),b=V(0,0),up=V(.31,.2,.93).normalize();
  return gridGeo(sides,seg,(u,v)=>{const R=typeof r==='function'?r(v):r;a.copy(f(v));d.copy(f(min(1,v+.01))).sub(f(max(0,v-.01))).normalize();n.crossVectors(up,d);if(n.lengthSq()<1e-6)n.set(0,1,0);n.normalize();b.crossVectors(d,n);const w=-u*2*PI;return V(a.x,a.y,a.z).addScaledVector(n,cos(w)*R).addScaledVector(b,sin(w)*R)},true);
}
const poly=(pts)=>{ // point at t along straight segments
  const L=[0];for(let i=1;i<pts.length;i++)L.push(L[i-1]+pts[i].distanceTo(pts[i-1]));
  return t=>{const s=t*L.at(-1);let i=1;while(i<L.length-1&&s>L[i])i++;return pts[i-1].clone().lerp(pts[i],(s-L[i-1])/(L[i]-L[i-1]||1))};
};
const sag=(a,b,d)=>t=>{const p=a.clone().lerp(b,t);p.y-=4*d*t*(1-t);return p};
function foil(root,tip,yr,yt,thick,n=14){ // root/tip: [x leading edge, x trailing edge]; a NACA-like fin
  const g=gridGeo(2*n,8,(u,v)=>{const s=u<.5?1:-1,q=abs(1-2*u);const c=q*q; // 0 leading edge, 1 trailing edge
    const le=lerp(root[0],tip[0],v),te=lerp(root[1],tip[1],v),ch=le-te;
    return V(le-ch*c,lerp(yr,yt,v),s*thick*ch*(2.6*Math.sqrt(c)*(1-c)))},false);
  return g;
}

// sailcloth with panel seams; needs no canvas
function seams(k){const n=512,d=new Uint8Array(n*4);for(let i=0;i<n;i++){const q=(i*k/n)%1,c=q<.022?.86:1;d.set([252*c,251*c,245*c,255],4*i)}
  const t=new THREE.DataTexture(d,1,n);t.colorSpace=THREE.SRGBColorSpace;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=8;t.needsUpdate=true;return t}

export function createYacht(){
  const group=new THREE.Group(),frame=new THREE.Group(),parts={},dyn=[];
  group.name='yacht';frame.rotation.y=PI/2;group.add(frame);
  const add=(id,geo,mat,parent=frame,pos)=>{const m=new THREE.Mesh(geo,mat);if(pos)m.position.copy(pos);m.userData.part=id;m.castShadow=m.receiveShadow=true;parent.add(m);(parts[id]??=[]).push(m);return m};
  const both=f=>{f(1);f(-1)};

  const gel=M('#f7f8f6',.35),deckM=M('#ece9df',.8),teak=M('#b98a55',.75),steel=M('#c3ccd1',.28,.75),alu=M('#d3d9dc',.4,.5),black=M('#23292d',.55),dark=M('#141d24',.25,.1),
    glass=M('#1d3440',.12,.2),lead=M('#2b4a5c',.6),wire=M('#8d989e',.35,.7),wood=M('#8a5a2e',.5),
    cloth=M('#ffffff',.85,0,{side:THREE.DoubleSide,map:seams(9)}),clothJ=M('#ffffff',.85,0,{side:THREE.DoubleSide,map:seams(8)}),edge=M('#8a9aa3',.8),batten=M('#9db4c0',.7),patch=M('#c9d3d8',.8,0,{side:THREE.DoubleSide}),
    rope={main:M('#2f6fb3',.9),jib:M('#2e8b57',.9),hal:M('#d08a1d',.9),trim:M('#7a4fa3',.9),dock:M('#26333b',.95),grey:M('#6d7a81',.9)};

  // ---------------------------------------------------------------- hull
  const paint=(()=>{ // colour depends on height only: antifouling, boot stripe, topsides, blue band under the rail
    const n=256,d=new Uint8Array(n*4),c=(y)=>y<.04?[158,52,44]:y<.1?[255,255,255]:y<.15?[26,72,104]:[248,249,247];
    for(let i=0;i<n;i++)d.set([...c(i/n*2-.6),255],4*i);
    const t=new THREE.DataTexture(d,1,n);t.colorSpace=THREE.SRGBColorSpace;t.magFilter=t.minFilter=THREE.LinearFilter;t.needsUpdate=true;return t})();
  const section=(t,a)=>{ // a from -1 (port rail) over 0 (centreline) to 1 (starboard rail)
    const b=beam(t),s=sheer(t),k=bottom(t),h=abs(a)*PI/2,p=lerp(.78,1.15,smooth((t-.55)/.45));
    const y=k+(s-k)*(1-pow(cos(h),1.25)),x=STERN+LEN*t+.32*(y-1.31)*pow(t,9);
    return V(x,y,sign(a)*b*pow(sin(h),p))};
  const hull=gridGeo(48,72,(u,v)=>section(v,u*2-1));
  {const p=hull.attributes.position,uv=hull.attributes.uv;for(let i=0;i<p.count;i++)uv.setXY(i,.5,(p.getY(i)+.6)/2)}
  const hullM=M('#ffffff',.3,0,{map:paint,side:THREE.DoubleSide});
  add('rumpf',hull,hullM);
  {const n=48,pos=[],uv=[],idx=[],c=section(0,0);pos.push(STERN,.5,0);uv.push(.5,.55);
    for(let i=0;i<=n;i++){const p=section(0,i/n*2-1);pos.push(p.x,p.y,p.z);uv.push(.5,(p.y+.6)/2);if(i<n)idx.push(0,i+1,i+2)}
    idx.push(0,n+1,1);const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();add('spiegel',g,hullM)}
  both(s=>add('fussreling',tubeGeo(t=>{const x=lerp(STERN+.02,BOW-.03,t);return V(x+.32*(sheer(T(x))-1.31)*pow(T(x),9),sheer(T(x))+.035,s*max(.0,beam(T(x))-.03))},.028,60),teak));

  add('kiel',foil([1.0,-.75],[.62,-.52],-.38,-1.62,.075),lead);
  {const g=new THREE.SphereGeometry(1,24,14);g.scale(.85,.15,.19);add('kiel',g,lead,frame,V(.02,-1.66,0))}
  // saildrive and propeller
  add('propeller',foil([-1.78,-2.1],[-1.8,-2.06],-.36,-.82,.11),alu);
  {const g=new THREE.SphereGeometry(1,16,10);g.scale(.24,.075,.075);add('propeller',g,alu,frame,V(-1.96,-.82,0));
    for(let i=0;i<3;i++){const s=new THREE.Shape();s.moveTo(-.025,.03);s.bezierCurveTo(-.11,.1,-.1,.22,0,.235);s.bezierCurveTo(.09,.2,.08,.1,.025,.03);
      const b=new THREE.ExtrudeGeometry(s,{depth:.012,bevelEnabled:false});b.rotateY(.55);b.rotateZ(i*2*PI/3);b.rotateY(-PI/2);add('propeller',b,M('#c79a3b',.3,.7),frame,V(-2.2,-.82,0))}}

  // rudder and tiller turn together
  const rudder=new THREE.Group();rudder.position.set(-4.56,0,0);frame.add(rudder);
  add('ruder',foil([-.02,-.5],[-.12,-.46],.62,-1.28,.05),gel,rudder);
  {const g=new THREE.BoxGeometry(.24,.56,.08);add('ruder',g,black,rudder,V(-.13,.85,0))}
  for(const y of[.2,.78])add('ruder',new THREE.CylinderGeometry(.035,.035,.12,12),steel,rudder,V(.02,y,0));
  add('pinne',tubeGeo(t=>V(lerp(-.2,1.5,t),1.13+.13*sin(t*PI*.75)+.08*t,0),t=>lerp(.036,.022,t),24,10),wood,rudder);
  add('ausleger',tubeGeo(t=>V(lerp(1.42,.45,t),lerp(1.32,1.31,t),.045),.012,8),black,rudder);
  add('ausleger',new THREE.SphereGeometry(.026,12,8),black,rudder,V(1.42,1.325,.03));

  // ---------------------------------------------------------------- deck
  const CX=[-3.95,CA],CW=.78,FLOOR=.35; // cockpit well
  const strip=(x0,x1,z0,z1,n,k=8)=>gridGeo(k,n,(u,v)=>{const x=lerp(x0,x1,v),z=lerp(z0(x),z1(x),u);return V(x,deckY(x,z),z)});
  const rail=x=>beam(T(x));
  add('deck',strip(CA,BOW-.02,x=>-rail(x),rail,44,12),deckM);
  add('deck',strip(STERN,CX[0],x=>-rail(x),rail,4,12),deckM);
  add('deck',strip(...CX,()=>CW,rail,16),deckM);add('deck',strip(...CX,x=>-rail(x),()=>-CW,16),deckM);
  const quad=(id,mat,a,b,c,d)=>add(id,gridGeo(1,1,(u,v)=>a.clone().lerp(b,u).lerp(d.clone().lerp(c,u),v)),mat);
  const well=M('#e4e1d6',.8,0,{side:THREE.DoubleSide});
  quad('cockpit',teak.clone(),V(CX[0],FLOOR,-CW),V(CX[0],FLOOR,CW),V(CX[1],FLOOR,CW),V(CX[1],FLOOR,-CW)).material.side=THREE.DoubleSide;
  both(s=>{quad('cockpit',well,V(CX[0],FLOOR,s*CW),V(CX[1],FLOOR,s*CW),V(CX[1],1.12,s*CW),V(CX[0],1.12,s*CW));
    add('cockpit',new THREE.BoxGeometry(2.7,.4,.4),gel,frame,V(-2.6,FLOOR+.2,s*.58));
    for(let i=0;i<4;i++)add('cockpit',new THREE.BoxGeometry(2.62,.018,.08),teak,frame,V(-2.6,FLOOR+.41,s*(.44+i*.095)));
    // coaming
    add('suell',gridGeo(6,20,(u,v)=>{const x=lerp(-3.7,-1.02,v),h=.2*smooth(v*5);const p=[[.775,0],[.785,.6],[.8,.95],[.86,1],[.91,.92],[.95,.4],[.97,0]][Math.round(u*6)];return V(x,deckY(x,.85)-.01+h*p[1],s*p[0])}),Object.assign(gel.clone(),{side:THREE.DoubleSide}))});
  for(const x of CX)quad('cockpit',well,V(x,FLOOR,-CW),V(x,FLOOR,CW),V(x,1.02,CW),V(x,1.02,-CW));

  // coachroof, windows, hatches
  add('aufbau',gridGeo(36,40,(u,v)=>cab(lerp(CA,CF,v),PI*(1-u))),gel);
  {const n=36,pts=[];for(let i=0;i<=n;i++)pts.push(cab(CA,PI*i/n));const s=new THREE.Shape(pts.map(p=>new THREE.Vector2(p.z,p.y)));const g=new THREE.ShapeGeometry(s);g.rotateY(-PI/2);
    // ShapeGeometry lies in x/y: after the turn local x runs along z
    add('aufbau',g,Object.assign(gel.clone(),{side:THREE.DoubleSide}),frame,V(CA,0,0))}
  both(s=>{for(const[a,b]of[[-.85,.15],[.4,1.25]])add('fenster',gridGeo(8,20,(u,v)=>{const e=pow(1-pow(abs(2*v-1),5),.5),x=lerp(a,b,v),m=.21,f=m+(u-.5)*.28*e;return cab(x,s>0?f:PI-f,.008)}),Object.assign(glass.clone(),{side:THREE.DoubleSide}))});
  // companionway: opening, washboards, sliding hatch
  add('niedergang',new THREE.BoxGeometry(.03,.62,.6),dark,frame,V(CA-.012,1.2,0));
  both(s=>add('niedergang',new THREE.BoxGeometry(.05,.66,.045),teak,frame,V(CA-.015,1.19,s*.32)));
  for(let i=0;i<2;i++)add('steckschott',new THREE.BoxGeometry(.025,.165,.59),wood,frame,V(CA-.035,.965+i*.172,0));
  add('schiebeluk',new THREE.BoxGeometry(.72,.05,.66),M('#dfe4e4',.4),frame,V(CA+.42,roofY(CA+.4)+.035,0));
  both(s=>add('schiebeluk',new THREE.BoxGeometry(1.25,.03,.03),teak,frame,V(CA+.65,roofY(CA+.65,.36)+.02,s*.36)));
  {const x=2.85,y=deckY(x)+.035;add('vorluk',new THREE.BoxGeometry(.52,.06,.52),alu,frame,V(x,y,0));add('vorluk',new THREE.BoxGeometry(.43,.03,.43),glass,frame,V(x,y+.025,0))}
  both(s=>add('handlauf',tubeGeo(t=>V(lerp(-.3,1.5,t),roofY(lerp(-.3,1.5,t),.62)+.02+.05*pow(abs(sin(t*PI*3)),.35),s*lerp(.64,.52,t)),.016,48),teak));
  add('kompass',new THREE.CylinderGeometry(.075,.085,.06,24).rotateZ(PI/2),black,frame,V(CA-.03,1.3,.55));
  add('kompass',new THREE.SphereGeometry(.06,20,12),M('#cfe6ee',.1,.1),frame,V(CA-.055,1.3,.55));
  add('kompass',new THREE.CylinderGeometry(.045,.045,.02,20).rotateZ(PI/2),M('#1f4f7a',.6),frame,V(CA-.1,1.3,.55));
  add('fahrhebel',new THREE.CylinderGeometry(.06,.06,.03,20).rotateX(PI/2),black,frame,V(-3.1,.93,CW-.02));
  add('fahrhebel',tubeGeo(poly([V(-3.1,.93,CW-.05),V(-3.03,1.12,CW-.07)]),.012,4,8),steel);
  add('fahrhebel',new THREE.SphereGeometry(.03,14,10),M('#c43a2a',.4),frame,V(-3.03,1.13,CW-.07));

  // pulpit, stanchions, lifelines
  const tube=(id,pts,r,mat,seg=30,par)=>add(id,tubeGeo(poly(pts),r,seg,8),mat,par);
  const curve=(id,pts,r,mat,seg=36,par)=>{const c=new THREE.CatmullRomCurve3(pts,false,'centripetal');return add(id,tubeGeo(t=>c.getPoint(t),r,seg,8),mat,par)};
  const at=(x,z,h)=>V(x,deckY(x,z)+h,z);
  {const a=3.35,za=side(a,.08),m=4.15,zm=side(m,.05);
    curve('bugkorb',[at(a,za,.62),at(m,zm+.12,.66),V(4.72,2.02,.2),V(4.8,2.03,0),V(4.72,2.02,-.2),at(m,-zm-.12,.66),at(a,-za,.62)],.016,steel,60);
    curve('bugkorb',[at(a,za,.32),at(m,zm+.07,.34),V(4.62,1.68,.16),V(4.62,1.68,-.16),at(m,-zm-.07,.34),at(a,-za,.32)],.012,steel,50);
    both(s=>{tube('bugkorb',[at(a,s*za,0),at(a,s*za,.62)],.016,steel,2);tube('bugkorb',[at(m,s*(zm-.04),0),at(m,s*(zm+.12),.66)],.016,steel,2);tube('bugkorb',[V(4.48,1.3,s*.07),V(4.72,2.02,s*.2)],.016,steel,2)})}
  {const a=-3.55,za=side(a,.07),m=-4.4,zm=side(m,.08);
    both(s=>{for(const h of[.62,.32])curve('heckkorb',[at(a,s*za,h),at(m+.18,s*(zm+.01),h),at(m,s*(zm-.14),h),at(m,s*.42,h)],h>.5?.016:.012,steel,30);
      tube('heckkorb',[at(a,s*za,0),at(a,s*za,.62)],.016,steel,2);tube('heckkorb',[at(m,s*.42,0),at(m,s*.42,.62)],.016,steel,2);tube('heckkorb',[at(m+.05,s*(zm-.06),0),at(m+.05,s*(zm-.06),.62)],.016,steel,2)})
  const xs=[2.1,.75,-.75,-2.2];
    both(s=>{for(const x of xs){const z=s*side(x,.07);tube('relingsstuetze',[at(x,z,0),at(x,z,.62)],.014,steel,2);add('relingsstuetze',new THREE.CylinderGeometry(.03,.036,.07,12),steel,frame,at(x,z,.03))}
      for(const h of[.61,.32])tube('reling',[3.35,...xs,-3.55].map(x=>at(x,s*side(x,.07),h)),.006,wire,60)})}

  // cleats, winches, clutches
  const cleat=(p,id='klampe',par=frame)=>{for(const d of[-.045,.045])add(id,new THREE.CylinderGeometry(.013,.018,.05,10),steel,par,p.clone().add(V(d,.025)));const g=new THREE.CapsuleGeometry(.014,.22,4,10);g.rotateZ(PI/2);add(id,g,steel,par,p.clone().add(V(0,.055)))};
  const cleats={vorn:s=>at(3.75,s*side(3.75,.2),.0),mitte:s=>at(-.2,s*side(-.2,.13),0),achtern:s=>at(-4.2,s*side(-4.2,.16),0)};
  both(s=>{for(const f of Object.values(cleats))cleat(f(s))});
  const winch=(id,p,k=1)=>{const pts=[[.075,0],[.075,.02],[.052,.035],[.045,.07],[.052,.105],[.062,.115],[.062,.135],[.02,.14],[0,.14]].map(([a,b])=>new THREE.Vector2(a*k,b*k));add(id,new THREE.LatheGeometry(pts,24),steel,frame,p)};
  const sheetWinch=s=>V(-2.0,deckY(-2,.88)+.19,s*.88),halWinch=s=>V(-1.02,roofY(-1.02,.6),s*.6);
  both(s=>{winch('schotwinsch',sheetWinch(s),1.25);winch('fallwinsch',halWinch(s),1)});
  {const p=sheetWinch(1).add(V(0,.185));add('winschkurbel',new THREE.BoxGeometry(.25,.018,.03),steel,frame,p.clone().add(V(.11,0)));add('winschkurbel',new THREE.CylinderGeometry(.018,.018,.11,12),black,frame,p.clone().add(V(.22,.065)))}
  both(s=>{for(let i=0;i<2;i++){const z=s*(.5+i*.07);add('stopper',new THREE.BoxGeometry(.13,.05,.045),black,frame,V(-.72,roofY(-.72,abs(z))+.022,z));add('stopper',new THREE.BoxGeometry(.11,.016,.03),M('#b8c4ca',.4),frame,V(-.7,roofY(-.72,abs(z))+.056,z))}});

  // anchor and bow roller
  add('bugrolle',new THREE.BoxGeometry(.4,.03,.1),steel,frame,V(4.6,1.37,-.1));add('bugrolle',new THREE.CylinderGeometry(.03,.03,.09,14).rotateX(PI/2),black,frame,V(4.76,1.38,-.1));
  tube('anker',[V(4.3,1.43,-.1),V(4.8,1.42,-.1),V(4.93,1.2,-.1)],.02,steel,20);
  {const s=new THREE.Shape();s.moveTo(0,.2);s.lineTo(.13,-.12);s.lineTo(0,-.07);s.lineTo(-.13,-.12);const g=new THREE.ExtrudeGeometry(s,{depth:.02,bevelEnabled:true,bevelSize:.006,bevelThickness:.006,bevelSegments:1});g.rotateX(-PI/2);g.rotateY(PI/2);g.rotateZ(1.05);add('anker',g,steel,frame,V(4.93,1.13,-.1))}
  for(let i=0;i<13;i++){const x=4.28-i*.036,g=new THREE.TorusGeometry(.017,.005,6,12);g.scale(1.4,1,1);if(i%2)g.rotateX(PI/2);add('ankerkette',g,steel,frame,V(x,lerp(1.43,deckY(3.85,.1)+.03,smooth(i/12)),-.1))}
  add('ankerkasten',new THREE.BoxGeometry(.42,.02,.4),M('#d9d5c8',.8),frame,at(3.62,0,.012));add('ankerkasten',new THREE.BoxGeometry(.05,.02,.1),steel,frame,at(3.45,0,.03));

  // stern gear
  both(s=>tube('badeleiter',[V(-4.44,1.1,.62+s*.13),V(-4.6,1.02,.62+s*.13),V(-4.6,.12,.62+s*.13)],.014,steel,20));
  for(let i=0;i<3;i++)tube('badeleiter',[V(-4.6,.2+i*.27,.49),V(-4.6,.2+i*.27,.75)],.014,steel,2);
  {const g=new THREE.TorusGeometry(.17,.05,12,28,PI*1.5);g.rotateZ(-PI/4+PI/2);g.rotateY(PI/2);add('rettungskragen',g,M('#f0b51c',.7),frame,V(-4.47,1.42,-.7))}
  tube('nationale',[V(-4.42,1.05,-.36),V(-4.75,2.0,-.36)],.012,wood,2);
  ['#1a1a1a','#cc1f1f','#f2c01d'].forEach((c,i)=>add('nationale',gridGeo(10,1,(u,v)=>V(-4.73-.42*u+(.035)*(i+v)*1.05,1.94-(i+v)*.105-.05*u,-.36+.04*sin(u*5)*u),),M(c,.8,0,{side:THREE.DoubleSide})));

  // ------------------------------------------------- mast, standing rigging
  {const g=new THREE.CylinderGeometry(.062,.075,TOP-1.38,20);g.scale(1.15,1,.8);add('mast',g,alu,frame,V(MX,(TOP+1.38)/2));add('mast',new THREE.BoxGeometry(.24,.05,.1),alu,frame,V(MX,TOP+.02));add('mast',new THREE.CylinderGeometry(.13,.14,.04,20),alu,frame,V(MX,roofY(MX)+.01))}
  const spread=s=>V(.42,7.05,s*.86),plate=s=>at(.3,s*side(.3,.1),.02),plateL=s=>at(-.02,s*side(-.02,.13),.02);
  const wireTo=(id,a,b,spann=true)=>{tube(id,[a,b],.0085,wire,2);if(spann){const d=a.clone().sub(b).normalize();add('wantenspanner',tubeGeo(poly([b.clone().addScaledVector(d,.04),b.clone().addScaledVector(d,.3)]),.017,2,8),steel)}};
  both(s=>{tube('saling',[V(MX,7,s*.05),spread(s)],.022,alu,2);
    tube('oberwant',[V(MX,11.15,s*.05),spread(s)],.0085,wire,2);wireTo('oberwant',spread(s),plate(s));wireTo('unterwant',V(MX,6.9,s*.05),plateL(s));
    for(const p of[plate(s),plateL(s)])add('puetting',new THREE.BoxGeometry(.1,.07,.018),steel,frame,p.clone().add(V(0,.01)))});
  tube('vorstag',[STAY1,STAY0],.013,wire,2);
  {const j=V(-3.98,3.3);tube('achterstag',[V(MX-.1,TOP),j],.0085,wire,2);both(s=>wireTo('achterstag',j,at(-4.38,s*.78,.02)));add('achterstag',new THREE.CylinderGeometry(.035,.035,.025,12).rotateX(PI/2),steel,frame,j)}
  // furler drum
  {const d=STAY1.clone().sub(STAY0).normalize(),q=new THREE.Quaternion().setFromUnitVectors(V(0,1),d);for(const[k,r,h]of[[.1,.09,.018],[.15,.05,.1],[.2,.09,.018]]){const m=add('rollanlage',new THREE.CylinderGeometry(r,r,h,24),black,frame,STAY0.clone().addScaledVector(d,k));m.quaternion.copy(q)}
    const xs=[3.6,2.1,.75,-.75,-2.2,-2.6];tube('reffleine-fock',[STAY0.clone().addScaledVector(d,.15).add(V(-.04,0,-.05)),...xs.map(x=>at(x,-side(x,.1),.07))],.008,rope.grey,60)}

  // lights and wind indicator
  const lamp=(c,e)=>M(c,.3,0,{emissive:e??c,emissiveIntensity:.55});
  both(s=>add('seitenlichter',new THREE.SphereGeometry(.055,18,12),lamp(s>0?'#12a150':'#d6251f'),frame,V(4.66,1.86,s*.18)));
  add('hecklicht',new THREE.SphereGeometry(.05,18,12),lamp('#fff6d8'),frame,at(-4.45,.42,.55));
  add('topplicht',new THREE.CylinderGeometry(.045,.045,.09,16),lamp('#fff6d8'),frame,V(MX+.13,7.6));add('topplicht',new THREE.CylinderGeometry(.05,.05,.02,16),black,frame,V(MX+.13,7.66));
  add('ankerlicht',new THREE.CylinderGeometry(.045,.045,.09,16),lamp('#fff6d8'),frame,V(MX-.09,TOP+.1));add('ankerlicht',new THREE.CylinderGeometry(.05,.05,.02,16),black,frame,V(MX-.09,TOP+.155));
  const vane=new THREE.Group();vane.position.set(MX+.1,TOP+.05,0);frame.add(vane);
  tube('verklicker',[V(0,0),V(0,.26)],.007,black,2,vane);
  const arrow=new THREE.Group();arrow.position.y=.26;vane.add(arrow);
  tube('verklicker',[V(-.2,0),V(.2,0)],.008,black,2,arrow);add('verklicker',new THREE.ConeGeometry(.03,.09,12).rotateZ(-PI/2),M('#d6251f',.5),arrow,V(.23,0));add('verklicker',new THREE.BoxGeometry(.11,.09,.006),M('#d6251f',.5),arrow,V(-.17,0));
  both(s=>tube('verklicker',[V(0,.12),V(-.18,.12,s*.13)],.005,black,2,vane));

  // ------------------------------------------------- boom, sails and the lines tied to them
  const st={boom:-.2,jib:-.2,side:-1,main:1,jibOut:1,rudder:0,luff:0,time:0,wind:.75};
  const boom=new THREE.Group();boom.position.copy(GOOSE);frame.add(boom); // local -x runs aft
  {const g=new THREE.CylinderGeometry(.055,.055,3.5,18);g.scale(.85,1,1.2);g.rotateZ(PI/2);add('grossbaum',g,alu,boom,V(-1.8,0));
    add('luemmel',new THREE.BoxGeometry(.12,.1,.05),steel,boom,V(0,0));add('grossbaum',new THREE.BoxGeometry(.03,.14,.1),black,boom,V(-3.56,0));
    tube('unterliekstrecker',[V(-3.36,.15),V(-3.55,.08),V(-3.57,-.02)],.009,rope.trim,8,boom)}
  const boomPt=(r,dy=0)=>V(GOOSE.x-r*cos(st.boom),GOOSE.y+dy,r*sin(st.boom));

  const flap=(u,w)=>st.luff*.32*sin(u*7-st.time*9+w*5)*u;
  const mainPt=(u,w)=>{ // w: height in the full sail, 0 foot, 1 head
    const cut=1-st.main,chord=lerp(E,.14,w)+.42*pow(sin(PI*w),.9),a=st.boom+st.side*.2*pow(w,1.2),d=u*chord,
      belly=(st.side*lerp(.035,.115,smooth(w*5))*(1-st.luff*.9)*3.1*pow(u,.75)*(1-u)+flap(u,w)*smooth(w*6+.15))*chord;
    return V(GOOSE.x+.0-d*cos(a)+belly*sin(a),FOOT+(w-cut)*HOIST,d*sin(a)+belly*cos(a))};
  const mw=v=>lerp(1-st.main,1,v);
  const jibPt=(u,v)=>{
    const p=onStay(lerp(.05,.955,v)),L=3.5*(1-v)*st.jibOut+.03,a=st.jib+st.side*.22*v,d=u*L,
      belly=(st.side*.13*(1-st.luff*.9)*3.1*pow(u,.75)*(1-u)+flap(u,v))*L;
    return V(p.x-.05-d*cos(a)+belly*sin(a),p.y+.1*d-.22*4*u*(1-u)*pow(1-v,8)*st.jibOut,p.z+d*sin(a)+belly*cos(a))};
  const mainG=new THREE.Group(),jibG=new THREE.Group();frame.add(mainG,jibG);
  const flex=(id,geo,mat,par,when)=>{const m=add(id,geo,mat,par);dyn.push(()=>{m.visible=!when||when();if(m.visible)geo.userData.refresh()});return m};
  const mainUp=()=>st.main>.04,jibUp=()=>st.jibOut>.06;
  flex('grosssegel',gridGeo(18,40,(u,v)=>mainPt(u,mw(v))),cloth,mainG,mainUp);
  flex('fock',gridGeo(18,36,(u,v)=>jibPt(u,v)),clothJ,jibG,jibUp);
  const crisp=(m,when)=>dyn.push(()=>{m.visible=when()});
  const edges=(pt,h,par,up)=>{
    flex('vorliek',tubeGeo(t=>pt(0,h(t)),.017,40),edge,par,up);flex('achterliek',tubeGeo(t=>pt(1,h(t)),.014,40),edge,par,up);flex('unterliek',tubeGeo(t=>pt(t,h(0)),.015,24),edge,par,up);
    const corner=(id,u,v,du,dv)=>{const off=k=>gridGeo(5,5,(a,b)=>{const p=pt(clamp(u+du*a*(1-b)),h(clamp(v+dv*b))),q=pt(clamp(u+du*a*(1-b)+.01),h(clamp(v+dv*b)));p.z+=k;return p});
        flex(id,off(.012),patch,par,up);flex(id,off(-.012),patch,par,up);
        const ring=add(id,new THREE.TorusGeometry(.035,.011,8,20),steel,par);crisp(ring,up);dyn.push(()=>ring.position.copy(pt(clamp(u+du*.12),h(clamp(v+dv*.18)))))};
    corner('kopf',0,1,1,-.045);corner('hals',0,0,.13,.05);corner('schothorn',1,0,-.13,.05)};
  edges(mainPt,mw,mainG,mainUp);edges(jibPt,v=>v,jibG,jibUp);
  for(const w of[.18,.38,.58,.78]){for(const k of[1,-1])flex('segellatten',gridGeo(10,1,(u,v)=>{const p=mainPt(lerp(w>.7?0:.42,.995,u),w+(v-.5)*.0075);p.z+=k*.011;return p}),Object.assign(batten,{side:THREE.DoubleSide}),mainG,()=>w>1.01-st.main)}
  for(const w of[.145,.28]){const vis=()=>w>1.01-st.main;for(const u of[.012,.988]){const r=add('reffkausch',new THREE.TorusGeometry(.04,.013,8,20),steel,mainG);dyn.push(()=>{r.visible=vis();r.position.copy(mainPt(u,w))})}
    for(let i=1;i<7;i++)for(const k of[1,-1])flex('reffkausch',tubeGeo(t=>{const p=mainPt(i/7,w-t*.02);p.z+=k*(.012+.03*t);return p},.009,3,6),rope.trim,mainG,vis)}
  // lowered mainsail on the boom, rolled jib round the forestay
  {const g=tubeGeo(t=>V(-.12-3.2*t,.17,0),t=>.115*pow(sin(PI*clamp(t*.94+.05)),.3),30,14),m=add('grosssegel',g,cloth,boom);const ties=[.2,.45,.7,.92].map(t=>add('grosssegel',new THREE.TorusGeometry(.115,.012,6,20).rotateY(PI/2),rope.main,boom,V(-.12-3.2*t,.17)));
    dyn.push(()=>{const k=1-st.main;m.visible=k>.08;m.scale.set(1,.55+.45*k,.55+.45*k);m.position.y=.17*(.45-.45*k);for(const x of ties)x.visible=k>.95});
    const r=add('fock',tubeGeo(t=>onStay(lerp(.05,.95,t)),t=>lerp(.075,.03,t),30,12),M('#2f6fb3',.85),jibG);dyn.push(()=>{r.visible=st.jibOut<.5})}

  // straight lines between two moving points
  const line=(id,a,b,r,mat,when)=>{const m=add(id,new THREE.CylinderGeometry(r,r,1,8),mat);const y=V(0,1);dyn.push(()=>{m.visible=!when||when();const p=a(),q=b(),d=q.clone().sub(p),l=d.length();m.position.copy(p).addScaledVector(d,.5);m.scale.set(1,l,1);m.quaternion.setFromUnitVectors(y,d.divideScalar(l||1))});return m};
  const block=(id,f,par=frame)=>{const m=add(id,new THREE.CylinderGeometry(.036,.036,.03,16).rotateX(PI/2),black,par);dyn.push(()=>m.position.copy(f()));return m};
  const TR=-2.55,car=()=>V(TR,.93,clamp(sin(st.boom)*1.1,-.45,.45));
  add('traveller',new THREE.BoxGeometry(.06,.05,1.54),alu,frame,V(TR,.86));add('traveller',new THREE.BoxGeometry(.05,.03,1.5),black,frame,V(TR,.895));
  {const m=add('traveller',new THREE.BoxGeometry(.12,.05,.13),steel);dyn.push(()=>m.position.copy(car()).add(V(0,-.02)))}
  for(const d of[-.045,0,.045])line('grossschot',()=>car().add(V(d*.7,.05)),()=>boomPt(3.02+d,-.11),.0085,rope.main);
  block('grossschot',()=>car().add(V(0,.05)));block('grossschot',()=>boomPt(3.02,-.11));
  const vb=V(MX-.12,roofY(MX)+.12);for(const d of[-.02,.02])line('baumniederholer',()=>vb.clone().add(V(0,0,d)),()=>boomPt(1.15,-.1).add(V(0,0,d)),.009,rope.trim);
  block('baumniederholer',()=>vb);block('baumniederholer',()=>boomPt(1.15,-.1));
  line('dirk',()=>boomPt(3.54,.04),()=>V(MX-.12,TOP-.02),.006,rope.grey);
  line('reffkausch',()=>mainPt(1,.145),()=>boomPt(3.4,.05),.008,rope.trim,()=>st.main>.86);
  // halyards: masthead, down the mast, back over the coachroof to the clutches
  const run=(id,s,y,i)=>tube(id,[V(MX+.1,y,s*.03),V(MX+.12,1.75,s*.05),V(MX+.1,roofY(MX)+.06,s*.13),V(.35,roofY(.35,.45)+.03,s*.42),V(-.72,roofY(-.72,.5)+.025,s*(.5+i*.07)),halWinch(s).add(V(.06,.07,-s*.03))],.0085,rope.hal,60);
  run('grossfall',1,TOP-.05,0);run('fockfall',-1,11.32,0);
  line('grossfall',()=>mainPt(0,1).add(V(0,.03)),()=>V(MX-.09,TOP-.02),.0085,rope.hal);
  line('fockfall',()=>jibPt(0,1),()=>V(MX+.09,11.34),.0085,rope.hal);
  // jib sheets: lead blocks on the side deck, tail to the cockpit winch
  const lead0=s=>at(.05,s*1.12,.07),clew=()=>jibPt(1,0);
  both(s=>{add('holepunkt',new THREE.BoxGeometry(1.0,.025,.035),black,frame,at(.05,s*1.12,.012));add('holepunkt',new THREE.BoxGeometry(.11,.04,.06),steel,frame,at(.05,s*1.12,.035));add('holepunkt',new THREE.CylinderGeometry(.038,.038,.03,16).rotateX(PI/2),black,frame,lead0(s));
    tube('fockschot',[lead0(s),V(-1.4,deckY(-1.4,1.05)+.08,s*1.06),sheetWinch(s).add(V(.09,.09,s*.02))],.0095,rope.jib,24);
    add('fockschot',new THREE.TorusGeometry(.066,.0095,8,24).rotateX(PI/2),rope.jib,frame,sheetWinch(s).add(V(0,.09)));
    const lazy=()=>s!==st.side,front=()=>{const c=clew();return V(max(c.x+.1,MX+.28),c.y-.12,s*.02)};
    line('fockschot',()=>!lazy()?clew():jibUp()?front():clew(),()=>lead0(s),.0095,rope.jib);
    line('fockschot',clew,front,.0095,rope.jib,()=>lazy()&&jibUp())});

  // ------------------------------------------------- harbour: fenders, mooring lines, jetty (to starboard)
  const harbour=new THREE.Group(),jetty=new THREE.Group();harbour.visible=false;frame.add(harbour);harbour.add(jetty);
  const decor=(geo,mat,pos)=>{const m=new THREE.Mesh(geo,mat);m.position.copy(pos);m.castShadow=m.receiveShadow=true;jetty.add(m);return m};
  const JZ=2.05,JY=.62;
  for(let i=0;i<34;i++)decor(new THREE.BoxGeometry(.34,.05,1.5),i%2?M('#a98a63',.9):M('#b4966f',.9),V(-6.1+i*.37,JY-.03,JZ+.75));
  for(const x of[-5.8,-2,2,5.8])for(const z of[.12,1.38])decor(new THREE.CylinderGeometry(.09,.09,2.6,14),M('#7a6143',.95),V(x,-.45,JZ+z));
  const post=x=>{cleat(V(x,JY,JZ+.2),'',jetty);return V(x,JY+.06,JZ+.2)};
  for(const x of[1.9,-.1,-2.1]){const z=side(x,-.13);const g=new THREE.CapsuleGeometry(.115,.42,8,18);add('fender',g,M('#1f4f7a',.45),harbour,V(x,.42,z));tube('fender',[V(x,.75,z),at(x,side(x,.0),.05),at(x,side(x,.07),.32)],.009,rope.dock,16,harbour)}
  const moor=(id,a,x,d)=>{const e=post(x),r=at(a.x,beam(T(a.x))+.01,.075),l=sag(r,e,d);add(id,tubeGeo(t=>t<.15?a.clone().add(V(0,.05)).lerp(r,t/.15):l((t-.15)/.85),.016,40,8),rope.dock,harbour)};
  moor('vorleine',cleats.vorn(1),5.5,.12);moor('achterleine',cleats.achtern(1),-5.7,.12);moor('vorspring',cleats.vorn(1),-.9,.1);moor('achterspring',cleats.achtern(1),.5,.1);
  delete parts[''];

  const rig={state:st,
    set(s={}){Object.assign(st,s);if(s.side==null&&s.boom!=null&&abs(st.boom)>.03)st.side=sign(st.boom);
      boom.rotation.y=st.boom;rudder.rotation.y=st.rudder;arrow.rotation.y=-st.wind;for(const f of dyn)f()},
    harbour(on,withJetty=on){harbour.visible=on;jetty.visible=withJetty},
    boom,rudder,mainsail:mainG,jib:jibG};
  rig.harbour.group=harbour;rig.harbour.jetty=jetty;
  rig.set();
  return{group,frame,parts,rig,dims:{length:LEN,beam:3.1,draught:1.8,mast:TOP+.35,boom:GOOSE.y}};
}
