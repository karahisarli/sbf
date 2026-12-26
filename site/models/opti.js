// An Optimist: 2.30 m, one spritsail, daggerboard, no engine. Same interface as yacht.js.
import * as THREE from 'three';
import {V,lerp,clamp,smooth,M,gridGeo,tubeGeo,poly,foil,seams} from './kit.js';

const {sin,cos,abs,sign,PI,min,max,pow}=Math;
const L=2.3,X=t=>-L/2+L*t;                                   // t 0 stern, 1 bow
const hump=(a,m,b,p)=>t=>t<p?lerp(a,m,sin(t/p*PI/2)):lerp(b,m,cos((t-p)/(1-p)*PI/2));
const gun=hump(.455,.565,.31,.45),chine=hump(.37,.43,.215,.42);           // half widths at the rail and at the bottom edge
const rail=t=>.27+.05*pow(max(0,.4-t)/.4,2)+.13*pow(max(0,t-.35)/.65,1.7),floor=t=>-.105+.115*pow(max(0,.45-t)/.45,2)+.3*pow(max(0,t-.45)/.55,2);
const T=x=>clamp(x/L+.5);
const inside=(x,y)=>lerp(chine(T(x)),gun(T(x)),clamp((y-floor(T(x)))/(rail(T(x))-floor(T(x)))));  // half width at a height
const MX=.83,MTOP=2.36,BY=.66;                               // mast position and top, boom height

export function createOpti(){
  const group=new THREE.Group(),frame=new THREE.Group(),parts={},dyn=[];
  group.name='opti';frame.rotation.y=PI/2;group.add(frame);
  const add=(id,geo,mat,parent=frame,pos)=>{const m=new THREE.Mesh(geo,mat);if(pos)m.position.copy(pos);m.userData.part=id;m.castShadow=m.receiveShadow=true;parent.add(m);(parts[id]??=[]).push(m);return m};
  const both=f=>{f(1);f(-1)},two={side:THREE.DoubleSide};
  const gel=M('#f7f8f6',.35,0,two),inner=M('#e9ecea',.6,0,two),wood=M('#a06a35',.55),alu=M('#d3d9dc',.4,.5),steel=M('#c3ccd1',.28,.75),black=M('#23292d',.55),edge=M('#8a9aa3',.8),patch=M('#c9d3d8',.8,0,two),
    cloth=M('#ffffff',.85,0,{...two,map:seams(6)}),bag=M('#e8a33a',.6),web=M('#2b4a5c',.9,0,two),rope={main:M('#2f6fb3',.9),trim:M('#7a4fa3',.9),spri:M('#d08a1d',.9),dock:M('#26333b',.95)};
  const tube=(id,pts,r,mat,par,seg=24)=>add(id,tubeGeo(poly(pts),r,seg,8),mat,par);

  // hull: flat bottom, two sides, flat transoms at both ends; a skin outside and one inside
  for(const[k,mat]of[[0,gel],[.014,inner]]){
    add('rumpf',gridGeo(8,40,(u,v)=>V(X(v),floor(v)+k,(u*2-1)*(chine(v)-k))),mat);
    both(s=>add('rumpf',gridGeo(6,40,(u,v)=>V(X(v),lerp(floor(v)+k,rail(v),u),s*(lerp(chine(v),gun(v),pow(u,.85))-k))),mat));
    for(const[t,id]of[[0,'spiegel'],[1,'bugspiegel']])add(id,gridGeo(8,6,(u,v)=>V(X(t)+(t?-k:k),lerp(floor(t),rail(t),v),(u*2-1)*lerp(chine(t),gun(t),v))),mat)}
  both(s=>add('scheuerleiste',tubeGeo(t=>V(X(t),rail(t)-.012,s*(gun(t)+.008)),.018,40,8),wood));
  for(const t of[0,1])add('scheuerleiste',tubeGeo(v=>V(X(t)+(t?.008:-.008),rail(t)-.012,lerp(-1,1,v)*gun(t)),.018,8,8),wood);

  // the bottom lies below the waterline: an unseen lid keeps the water (drawn later, transparent) out of the boat
  const lid=new THREE.Mesh(gridGeo(1,40,(u,v)=>V(X(v),.004,(u*2-1)*max(0,floor(v)<.004?inside(X(v),.004)-.004:0))),new THREE.MeshBasicMaterial({colorWrite:false,transparent:true,side:THREE.DoubleSide}));
  lid.renderOrder=4;lid.raycast=()=>{};frame.add(lid);

  // thwarts and daggerboard case
  const beam=(id,x,y,len,h=.022)=>add(id,new THREE.BoxGeometry(len,h,2*min(inside(x-len/2,y-h),inside(x+len/2,y-h))-.035),wood,frame,V(x,y));
  beam('mastducht',MX,rail(T(MX))-.045,.17);beam('ducht',.02,.2,.13);
  add('ducht',gridGeo(8,3,(u,v)=>{const y=lerp(floor(T(.02))+.015,.2,v);return V(.02,y,(u*2-1)*(inside(.02,y)-.015))}),inner);
  const SX=.235,post=x=>{const y=floor(T(x))+.012;add('schwertkasten',new THREE.BoxGeometry(.014,.21-y,.078),inner,frame,V(x,(.21+y)/2))};
  both(s=>add('schwertkasten',gridGeo(1,10,(u,v)=>{const x=lerp(SX+.18,SX-.18,v);return V(x,lerp(floor(T(x))+.008,.21,u),s*.032)}),inner));for(const x of[SX+.18,SX-.18])post(x);
  add('mastspur',new THREE.CylinderGeometry(.045,.055,.05,20),black,frame,V(MX,floor(T(MX))+.055));

  // daggerboard slides up and down
  const board=new THREE.Group();frame.add(board);
  add('schwert',foil([SX+.145,SX-.145],[SX+.1,SX-.135],.3,-.83,.032),M('#8fb2c4',.45),board);
  add('schwert',new THREE.BoxGeometry(.31,.03,.055),wood,board,V(SX,.315));

  // buoyancy bags, hiking straps, bailer, paddle, painter
  const cap=(x,y,z,r,l,ax)=>{const g=new THREE.CapsuleGeometry(r,l,8,20);ax==='x'?g.rotateZ(PI/2):g.rotateX(PI/2);g.scale(1,.9,1);add('auftriebskoerper',g,bag,frame,V(x,y,z))};
  both(s=>cap(-.52,.085,s*.33,.095,.56,'x'));cap(.965,.235,0,.07,.2,'z');
  for(const s of[1,-1]){add('ausreitgurt',gridGeo(1,20,(u,v)=>V(lerp(-1.1,.0,v),-.03+.1*pow(abs(v*2-1),2)+.05*sin(v*PI),s*.12+(u-.5)*.045)),web)}
  {const g=gridGeo(16,6,(u,v)=>{const a=u*2*PI,r=lerp(.045,.062,v);return V(cos(a)*r*1.2,v*.13,sin(a)*r)},true);add('oesfass',g,M('#c43a2a',.5,0,two),frame,V(.5,floor(T(.5))+.03,-.17));add('oesfass',new THREE.CylinderGeometry(.045,.045,.01,16),M('#c43a2a',.5),frame,V(.5,floor(T(.5))+.035,-.17));tube('oesfass',[V(.5+.07,floor(T(.5))+.14,-.17),V(.5+.12,floor(T(.5))+.11,-.17),V(.5+.06,floor(T(.5))+.05,-.17)],.008,M('#c43a2a',.5))}
  {const y=.04;tube('paddel',[V(-.35,y-.05,-.2),V(.0,y+.02,-.2),V(.12,y+.05,-.2)].slice(0,1).concat(V(-.95,y+.03,-.2)),.014,wood);const g=new THREE.SphereGeometry(1,16,10);g.scale(.15,.012,.06);add('paddel',g,wood,frame,V(-.27,y-.045,-.2))}
  add('schleppleine',tubeGeo(t=>{const a=t*PI*7;return V(.55+cos(a)*.075,floor(T(.55))+.045+t*.035,.17+sin(a)*.075)},.008,120,6),rope.dock);
  tube('schleppleine',[V(MX-.02,.1,.04),V(.66,.05,.12),V(.625,floor(T(.62))+.05,.17)],.008,rope.dock);

  // rudder and tiller
  const rudder=new THREE.Group();rudder.position.set(-L/2-.025,0,0);frame.add(rudder);
  add('ruder',foil([-.01,-.25],[-.03,-.22],.3,-.52,.035),M('#8fb2c4',.45),rudder);add('ruder',new THREE.BoxGeometry(.13,.17,.04),black,rudder,V(-.05,.3));
  for(const y of[.06,.24])add('ruder',new THREE.CylinderGeometry(.013,.013,.05,10),steel,rudder,V(.005,y));
  tube('pinne',[V(-.08,.385),V(.62,.43)],.014,alu,rudder);tube('ausleger',[V(.6,.45,.01),V(.1,.45,.02)],.009,black,rudder);

  // mast stands without shrouds or stays
  add('mast',new THREE.CylinderGeometry(.021,.0225,MTOP-floor(T(MX))-.02,20),alu,frame,V(MX,(MTOP+floor(T(MX))+.02)/2));add('mast',new THREE.CylinderGeometry(.023,.023,.02,20),black,frame,V(MX,MTOP));
  const st={boom:-.25,side:-1,main:1,rudder:0,luff:0,time:0,wind:.75,board:1};
  const vane=new THREE.Group();vane.position.set(MX,MTOP,0);frame.add(vane);
  tube('verklicker',[V(0,0),V(0,.12)],.004,black,vane,2);tube('verklicker',[V(-.09,.12),V(.09,.12)],.004,black,vane,2);add('verklicker',new THREE.ConeGeometry(.013,.04,10).rotateZ(-PI/2),M('#d6251f',.5),vane,V(.1,.12));add('verklicker',new THREE.BoxGeometry(.05,.04,.003),M('#d6251f',.5),vane,V(-.075,.12));

  const boom=new THREE.Group();boom.position.set(MX,BY,0);frame.add(boom);
  add('grossbaum',new THREE.CylinderGeometry(.016,.016,2.04,16).rotateZ(PI/2),alu,boom,V(-1.05,0));add('grossbaum',new THREE.TorusGeometry(.032,.009,8,20).rotateX(PI/2),black,boom,V(0,0));
  tube('unterliekstrecker',[V(-1.985,.055),V(-2.06,.01),V(-1.85,-.018)],.005,rope.trim,boom,10);
  // the sail has four corners, given as distance behind the mast and height
  const C={hals:[.045,.72],klau:[.045,2.33],schothorn:[1.985,.72],piek:[1.0,2.95]};
  const bx=(d,h,a,b=0)=>V(MX-d*cos(a)+b*sin(a),h,d*sin(a)+b*cos(a));
  const pt=(u,v)=>{const e=(i)=>lerp(lerp(C.hals[i],C.schothorn[i],u),lerp(C.klau[i],C.piek[i],u),v),d=e(0),a=st.boom+st.side*.14*v,w=lerp(1.94,.96,v);
    const b=(st.side*lerp(.03,.1,smooth(v*4))*(1-st.luff*.9)*3.1*pow(u,.75)*(1-u)+st.luff*.25*sin(u*7-st.time*9+v*4)*u)*w;
    return bx(d,e(1)-.07*4*u*(1-u)*pow(1-v,8)*(1-u*.3)+.05*sin(PI*u)*pow(v,8),a,b)};
  const sail=new THREE.Group();frame.add(sail);
  const flex=(id,geo,mat)=>{add(id,geo,mat,sail);dyn.push(()=>geo.userData.refresh())};
  flex('grosssegel',gridGeo(20,24,pt),cloth);
  flex('vorliek',tubeGeo(t=>pt(0,t),.007,16),edge);flex('achterliek',tubeGeo(t=>pt(1,t),.006,24),edge);flex('unterliek',tubeGeo(t=>pt(t,0),.006,24),edge);flex('oberliek',tubeGeo(t=>pt(t,1),.006,20),edge);
  for(const[id,u,v]of[['hals',0,0],['klau',0,1],['schothorn',1,0],['piek',1,1]]){const f=(a,b)=>pt(abs(u-.13*a*(1-b)),abs(v-.13*b));
    for(const k of[.004,-.004])flex(id,gridGeo(5,5,(a,b)=>{const p=f(a,b);p.z+=k;return p}),patch);
    const r=add(id,new THREE.TorusGeometry(.012,.004,8,16),steel,sail);dyn.push(()=>r.position.copy(pt(abs(u-.02),abs(v-.02))))}
  for(const v of[.33,.66])for(const k of[1,-1])flex('segellatten',gridGeo(8,1,(u,w)=>{const p=pt(lerp(.66,.995,u),v+(w-.5)*.013);p.z+=k*.004;return p}),Object.assign(M('#9db4c0',.7),two));
  for(let i=0;i<7;i++){const r=add('segelbaendsel',new THREE.TorusGeometry(.027,.004,6,18).rotateX(PI/2),rope.main,sail,V(MX-.006,lerp(.78,2.28,i/6)))}
  for(let i=1;i<7;i++)flex('segelbaendsel',tubeGeo(t=>{const p=pt(i/7,0),a=t*2*PI;return V(p.x,lerp(BY,p.y,.5)+cos(a)*(abs(p.y-BY)/2+.022),p.z*1+sin(a)*.02)},.004,16,6),rope.main);
  // the sprit pushes the peak up, on the windward side of the sail here
  const spr=()=>{const p=pt(1,1),a=V(MX-.02,1.13,-st.side*.045);return[a,p]};
  flex('spriet',tubeGeo(t=>{const[a,p]=spr();return a.lerp(p,t)},.0135,12,12),alu);
  flex('spriet',tubeGeo(t=>{const[a]=spr();return V(MX,1.6,-st.side*.024).lerp(a,t)},.005,4,6),rope.spri);
  // sail rolled round the mast when it is down
  const roll=add('grosssegel',new THREE.CapsuleGeometry(.055,1.75,6,16),cloth,frame,V(MX-.05,1.55));

  const line=(id,a,b,r,mat)=>{const m=add(id,new THREE.CylinderGeometry(r,r,1,8),mat),y=V(0,1);dyn.push(()=>{const p=a(),d=b().sub(p),l=d.length();m.position.copy(p).addScaledVector(d,.5);m.scale.set(1,l,1);m.quaternion.setFromUnitVectors(y,d.divideScalar(l||1))})};
  const boomPt=(r,dy)=>V(MX-r*cos(st.boom),BY+dy,r*sin(st.boom)),deckBlock=V(-.12,.0);
  add('grossschot',new THREE.CylinderGeometry(.022,.022,.018,16).rotateX(PI/2),black,frame,deckBlock);
  for(const k of[-.012,.012])line('grossschot',()=>deckBlock.clone().add(V(k)),()=>boomPt(1.0+k*2,-.035),.0055,rope.main);
  {const b=add('grossschot',new THREE.CylinderGeometry(.02,.02,.018,16).rotateX(PI/2),black);dyn.push(()=>b.position.copy(boomPt(1.0,-.035)))}
  tube('grossschot',[deckBlock,V(-.35,.02,.03),V(-.55,-.0,.06),V(-.62,-.05,.0)],.0055,rope.main);
  line('baumniederholer',()=>V(MX-.02,.44),()=>boomPt(.26,-.015),.005,rope.trim);

  const rig={state:st,
    set(s={}){Object.assign(st,s);if(s.side==null&&s.boom!=null&&abs(st.boom)>.03)st.side=sign(st.boom);
      boom.rotation.y=st.boom;rudder.rotation.y=st.rudder;vane.rotation.y=-st.wind;board.position.y=.66*(1-st.board);const up=st.main>.5;sail.visible=up;roll.visible=!up;for(const f of dyn)f()},
    harbour(){},boom,rudder,mainsail:sail};
  rig.set();
  return{group,frame,parts,rig,dims:{length:L,beam:1.13,draught:.84,mast:3.0,boom:BY}};
}
