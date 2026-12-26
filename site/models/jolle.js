// A training dinghy (Jolle): 4.70 m, mainsail and jib, pivoting centreboard, no engine. Same interface as yacht.js.
// It is a typical boat of this kind, not a copy of one class. All sizes in metres.
import * as THREE from 'three';
import {V,lerp,clamp,smooth,M,gridGeo,tubeGeo,poly,foil,seams} from './kit.js';

const {sin,cos,abs,sign,PI,min,max,pow}=Math;
const L=4.7,X=t=>-L/2+L*t,T=x=>clamp(x/L+.5);                 // t 0 stern, 1 bow
const half=t=>t<.42?lerp(.64,.85,sin(t/.42*PI/2)):.85*pow(max(0,cos((t-.42)/.58*PI/2)),.72);   // half width at the rail
const sheer=t=>.43+.2*pow(t,2.2),keel=t=>-.18+.17*pow(max(0,.42-t)/.42,2)+.2*pow(max(0,t-.5)/.5,2.6);
const skin=(t,u)=>{const a=u*PI/2,h=1-cos(a);return V(X(t)-.16*(1-h)*pow(t,8),lerp(keel(t),sheer(t),h),half(t)*pow(sin(a),.8))}; // u 0 keel, 1 rail
const wide=(t,y)=>half(t)*pow(sin(Math.acos(1-clamp((y-keel(t))/(sheer(t)-keel(t))))),.8);
const FRONT=.72,BACK=-2.31,FLOOR=.035;                         // cockpit
const well=x=>half(T(x))-.2,sole=x=>max(.02,min(well(x)-.05,wide(T(x),FLOOR)-.03));
const MX=.9,TOP=6.3,GOOSE=V(MX-.06,1.13),E=2.4,HEAD=6.12,FOOT=1.2,S0=V(2.2,.63),S1=V(MX+.05,5.05);

export function createJolle(){
  const group=new THREE.Group(),frame=new THREE.Group(),parts={},dyn=[];
  group.name='jolle';frame.rotation.y=PI/2;group.add(frame);
  const add=(id,geo,mat,parent=frame,pos)=>{const m=new THREE.Mesh(geo,mat);if(pos)m.position.copy(pos);m.userData.part=id;m.castShadow=m.receiveShadow=true;parent.add(m);(parts[id]??=[]).push(m);return m};
  const both=f=>{f(1);f(-1)},two={side:THREE.DoubleSide};
  const gel=M('#f6f7f5',.35,0,two),deckM=M('#dfe7e8',.75,0,two),tub=M('#cfdadd',.75,0,two),wood=M('#a06a35',.55),alu=M('#d3d9dc',.4,.5),steel=M('#c3ccd1',.28,.75),wire=M('#8d989e',.4,.6),black=M('#23292d',.55),edge=M('#8a9aa3',.8),patch=M('#c9d3d8',.8,0,two),fin=M('#8fb2c4',.45),
    cloth=M('#ffffff',.85,0,{...two,map:seams(9)}),web=M('#2b4a5c',.9,0,two),rope={main:M('#2f6fb3',.9),jib:M('#2f8f5b',.9),trim:M('#7a4fa3',.9),hal:M('#c4372b',.9),dock:M('#26333b',.95)};
  const tube=(id,pts,r,mat,par,seg=24)=>add(id,tubeGeo(poly(pts),r,seg,8),mat,par);

  // hull, transom, rubbing strake
  both(s=>add('rumpf',gridGeo(16,60,(u,v)=>{const p=skin(v,u);p.z*=s;return p}),gel));
  add('spiegel',gridGeo(24,8,(u,v)=>{const p=skin(0,abs(u*2-1));return V(p.x,lerp(p.y,sheer(0),v),p.z*sign(u*2-1))}),gel);
  both(s=>add('scheuerleiste',tubeGeo(t=>V(X(t),sheer(t)-.015,s*(half(t)+.006)),.02,60,8),wood));

  // foredeck, side decks, cockpit
  const crown=(t,z)=>sheer(t)+.04*(1-pow(z/max(.05,half(t)),2))*smooth((X(t)-FRONT+.25)/.4);
  add('deck',gridGeo(16,24,(u,v)=>{const t=lerp(T(FRONT),1,v),z=(u*2-1)*half(t);return V(X(t),crown(t,z),z)}),deckM);
  both(s=>add('deck',gridGeo(3,40,(u,v)=>{const x=lerp(-L/2,FRONT,v),t=T(x),z=lerp(well(x),half(t),u);return V(x,crown(t,z),s*z)}),deckM));
  both(s=>add('cockpit',gridGeo(3,40,(u,v)=>{const x=lerp(BACK,FRONT,v);return V(x,lerp(FLOOR,crown(T(x),well(x)),u),s*lerp(sole(x),well(x),u))}),tub));
  add('cockpit',gridGeo(8,40,(u,v)=>{const x=lerp(BACK,FRONT,v);return V(x,FLOOR,(u*2-1)*sole(x))}),tub);
  for(const x of[BACK,FRONT])add('cockpit',gridGeo(12,3,(u,v)=>{const z=(u*2-1)*lerp(sole(x),well(x),v);return V(x,lerp(FLOOR,crown(T(x),z),v),z)}),tub);
  add('deck',new THREE.BoxGeometry(L/2+BACK+.0,.012,2*well(BACK)),deckM,frame,V((BACK-L/2)/2,sheer(0)-.004));

  // thwart, centreboard case, hiking straps, self-bailer, paddle
  const TX=-.42;add('ducht',new THREE.BoxGeometry(.2,.03,2*well(TX)-.05),wood,frame,V(TX,.33));
  both(s=>add('schwertkasten',new THREE.BoxGeometry(1.24,.3,.02),gel,frame,V(-.08,.17,s*.035)));for(const x of[.54,-.7])add('schwertkasten',new THREE.BoxGeometry(.02,.3,.09),gel,frame,V(x,.17));
  both(s=>{for(const r of[-.055,.055])add('schwertkasten',new THREE.BoxGeometry(1.26,.022,.022),wood,frame,V(-.08,.325,r*s))});
  both(s=>add('ausreitgurt',gridGeo(1,24,(u,v)=>V(lerp(-2.1,-.5,v),FLOOR+.03+.13*sin(v*PI),s*.2+(u-.5)*.055)),web));
  both(s=>{add('lenzer',new THREE.BoxGeometry(.13,.014,.07),steel,frame,V(-.95,FLOOR+.008,s*.27));add('lenzer',new THREE.BoxGeometry(.05,.02,.03),black,frame,V(-.95,FLOOR+.02,s*.27))});
  {const z=.4;tube('paddel',[V(-.95,.11,z),V(.12,.11,z)],.015,wood);const g=new THREE.SphereGeometry(1,16,10);g.scale(.2,.014,.075);add('paddel',g,wood,frame,V(.27,.11,z))}

  // the centreboard turns about a bolt; 1 is down
  const PV=V(.38,.04),board=new THREE.Group();board.position.copy(PV);frame.add(board);
  add('schwert',foil([.13,-.17],[.02,-.17],.1,-1.13,.03),fin,board);
  {const b=add('schwert',new THREE.CylinderGeometry(.018,.018,.11,12).rotateX(PI/2),steel,frame,PV)}

  // rudder, tiller and extension
  const rudder=new THREE.Group();rudder.position.set(-L/2-.04,0,0);frame.add(rudder);
  add('ruder',foil([-.01,-.27],[-.05,-.23],.2,-.78,.035),fin,rudder);add('ruder',new THREE.BoxGeometry(.2,.34,.05),black,rudder,V(-.1,.32));
  for(const y of[.1,.34])add('ruder',new THREE.CylinderGeometry(.016,.016,.07,10),steel,rudder,V(.01,y));
  tube('pinne',[V(-.14,.51),V(1.08,.55)],.018,wood,rudder);tube('ausleger',[V(1.05,.575,.01),V(.35,.575,.05)],.011,black,rudder);

  // mast, shrouds with spreaders, forestay
  add('mastspur',new THREE.BoxGeometry(.2,.03,.12),steel,frame,V(MX,crown(T(MX),0)+.012));
  {const y=crown(T(MX),0)+.025,g=new THREE.CylinderGeometry(.03,.036,TOP-y,18);g.scale(1.15,1,.85);add('mast',g,alu,frame,V(MX,(TOP+y)/2));add('mast',new THREE.BoxGeometry(.13,.03,.05),black,frame,V(MX-.01,TOP+.01))}
  const screw=(a,b)=>{const d=a.clone().sub(b).normalize();add('wantenspanner',tubeGeo(poly([b.clone().addScaledVector(d,.02),b.clone().addScaledVector(d,.17)]),.011,2,8),steel)};
  both(s=>{const t=T(.55),foot=V(.55,sheer(t)+.03,s*(half(t)-.045)),tip=V(MX-.12,3.05,s*.36);
    tube('saling',[V(MX,3.05,s*.02),tip],.012,alu,undefined,2);tube('oberwant',[V(MX,5.0,s*.02),tip],.005,wire,undefined,2);tube('oberwant',[tip,foot],.005,wire,undefined,2);screw(tip,foot);
    add('puetting',new THREE.BoxGeometry(.06,.07,.012),steel,frame,foot.clone().add(V(0,-.01)))});
  tube('vorstag',[S1,S0],.006,wire,undefined,2);add('vorstag',new THREE.BoxGeometry(.07,.05,.014),steel,frame,S0.clone().add(V(0,-.01)));

  // cleat and painter on the foredeck
  {const x=1.75,y=crown(T(x),0);both(s=>add('klampe',new THREE.CylinderGeometry(.011,.013,.04,10),steel,frame,V(x+s*.03,y+.02)));add('klampe',new THREE.CapsuleGeometry(.012,.15,6,12).rotateZ(PI/2),steel,frame,V(x,y+.045));
    add('schleppleine',tubeGeo(t=>{const a=t*PI*7;return V(1.42+cos(a)*.1,crown(T(1.42),0)+.015+t*.04,sin(a)*.1)},.009,120,6),rope.dock);tube('schleppleine',[V(1.52,y+.015,.01),V(x-.04,y+.03,.02),V(x+.03,y+.03,-.02)],.009,rope.dock)}

  const st={boom:-.25,jib:-.25,side:-1,main:1,jibOut:1,rudder:0,luff:0,time:0,wind:.75,board:1};
  const vane=new THREE.Group();vane.position.set(MX,TOP+.02,0);frame.add(vane);
  tube('verklicker',[V(0,0),V(0,.2)],.005,black,vane,2);tube('verklicker',[V(-.13,.2),V(.13,.2)],.005,black,vane,2);add('verklicker',new THREE.ConeGeometry(.02,.06,10).rotateZ(-PI/2),M('#d6251f',.5),vane,V(.15,.2));add('verklicker',new THREE.BoxGeometry(.07,.06,.004),M('#d6251f',.5),vane,V(-.11,.2));

  // boom and sails
  const boom=new THREE.Group();boom.position.copy(GOOSE);frame.add(boom);
  {const g=new THREE.CylinderGeometry(.03,.03,2.46,16);g.rotateZ(PI/2);add('grossbaum',g,alu,boom,V(-1.27,0));add('grossbaum',new THREE.BoxGeometry(.02,.075,.055),black,boom,V(-2.51,0));add('luemmel',new THREE.BoxGeometry(.09,.06,.035),steel,boom,V(0,0));
    tube('unterliekstrecker',[V(-2.36,.08),V(-2.5,.035),V(-2.52,-.01)],.006,rope.trim,boom,8)}
  const boomPt=(r,dy=0)=>V(GOOSE.x-r*cos(st.boom),GOOSE.y+dy,r*sin(st.boom)),HOIST=HEAD-FOOT;
  const flap=(u,w)=>st.luff*.3*sin(u*7-st.time*9+w*5)*u;
  const mainPt=(u,w)=>{const c=lerp(E,.1,w)+.32*pow(sin(PI*w),.9),a=st.boom+st.side*.18*pow(w,1.2),d=u*c,b=(st.side*lerp(.03,.11,smooth(w*5))*(1-st.luff*.9)*3.1*pow(u,.75)*(1-u)+flap(u,w)*smooth(w*6+.15))*c;
    return V(GOOSE.x+.015-d*cos(a)+b*sin(a),FOOT+w*HOIST,d*sin(a)+b*cos(a))};
  const jibPt=(u,v)=>{const p=S0.clone().lerp(S1,lerp(.05,.95,v)),c=1.78*(1-v)+.02,a=st.jib+st.side*.2*v,d=u*c,b=(st.side*.12*(1-st.luff*.9)*3.1*pow(u,.75)*(1-u)+flap(u,v))*c;
    return V(p.x-.02-d*cos(a)+b*sin(a),p.y+.12*d-.1*4*u*(1-u)*pow(1-v,8),d*sin(a)+b*cos(a))};
  const mainG=new THREE.Group(),jibG=new THREE.Group();frame.add(mainG,jibG);
  const flex=(id,geo,mat,par)=>{add(id,geo,mat,par);dyn.push(()=>geo.userData.refresh())};
  flex('grosssegel',gridGeo(18,36,mainPt),cloth,mainG);flex('fock',gridGeo(16,30,jibPt),cloth,jibG);
  for(const[pt,par]of[[mainPt,mainG],[jibPt,jibG]]){
    flex('vorliek',tubeGeo(t=>pt(0,t),.009,30),edge,par);flex('achterliek',tubeGeo(t=>pt(1,t),.008,36),edge,par);flex('unterliek',tubeGeo(t=>pt(t,0),.008,24),edge,par);
    for(const[id,u,v,du,dv]of[['kopf',0,1,1,-.05],['hals',0,0,.13,.05],['schothorn',1,0,-.13,.05]]){
      for(const k of[.006,-.006])flex(id,gridGeo(5,5,(a,b)=>{const p=pt(clamp(u+du*a*(1-b)),clamp(v+dv*b));p.z+=k;return p}),patch,par);
      const r=add(id,new THREE.TorusGeometry(.02,.006,8,18),steel,par);dyn.push(()=>r.position.copy(pt(clamp(u+du*.12),clamp(v+dv*.18))))}}
  for(const w of[.2,.4,.6,.8])for(const k of[1,-1])flex('segellatten',gridGeo(10,1,(u,v)=>{const p=mainPt(lerp(.45,.995,u),w+(v-.5)*.007);p.z+=k*.006;return p}),Object.assign(M('#9db4c0',.7),two),mainG);
  // mainsail rolled on the boom, jib lying on the foredeck when they are down
  const packed=[add('grosssegel',tubeGeo(t=>V(-.1-2.25*t,.085),t=>.065*pow(sin(PI*clamp(t*.94+.05)),.3),30,14),cloth,boom),...[.2,.5,.8].map(t=>add('grosssegel',new THREE.TorusGeometry(.066,.007,6,20).rotateY(PI/2),rope.main,boom,V(-.1-2.25*t,.085)))];
  const jibDown=add('fock',tubeGeo(t=>{const x=lerp(1.12,2.12,t);return V(x,crown(T(x),0)+.05,.1*sin(t*9)*(1-t))},t=>.055*pow(sin(PI*clamp(t*.9+.06)),.4),30,12),cloth);

  // running rigging
  const line=(id,a,b,r,mat,par=frame)=>{const m=add(id,new THREE.CylinderGeometry(r,r,1,8),mat,par),y=V(0,1);dyn.push(()=>{const p=a(),d=b().sub(p),l=d.length();m.position.copy(p).addScaledVector(d,.5);m.scale.set(1,l,1);m.quaternion.setFromUnitVectors(y,d.divideScalar(l||1))})};
  const block=(id,f)=>{const m=add(id,new THREE.CylinderGeometry(.026,.026,.02,16).rotateX(PI/2),black);dyn.push(()=>m.position.copy(f()))};
  const sheet=V(-.62,.41);add('grossschot',new THREE.CylinderGeometry(.03,.04,.06,14),black,frame,V(-.62,.36));
  for(const k of[-.018,.018])line('grossschot',()=>sheet.clone().add(V(k)),()=>boomPt(1.42+k,-.05),.006,rope.main);block('grossschot',()=>sheet);block('grossschot',()=>boomPt(1.42,-.05));
  tube('grossschot',[sheet,V(-.9,.12,.08),V(-1.2,FLOOR+.012,.02),V(-1.45,FLOOR+.012,.12),V(-1.6,FLOOR+.012,-.02)],.006,rope.main);
  const vang=V(MX-.05,crown(T(MX),0)+.08);for(const k of[-.012,.012])line('baumniederholer',()=>vang.clone().add(V(0,0,k)),()=>boomPt(.62,-.045).add(V(0,0,k)),.005,rope.trim);block('baumniederholer',()=>vang);block('baumniederholer',()=>boomPt(.62,-.045));
  tube('grossfall',[V(MX-.05,TOP),V(MX+.05,TOP-.02),V(MX+.045,1,.03),V(MX+.045,.8,.035)],.005,rope.hal);tube('fockfall',[S1.clone().add(V(0,.04)),V(MX+.045,4.9,-.03),V(MX+.045,.8,-.035)],.005,rope.hal);
  line('grossfall',()=>mainPt(0,1).add(V(0,.01)),()=>V(MX-.05,TOP),.005,rope.hal,mainG);line('fockfall',()=>jibPt(0,1),()=>S1.clone().add(V(0,.04)),.005,rope.hal,jibG);
  for(const[s,id]of[[1,'grossfall'],[-1,'fockfall']])add(id,new THREE.CapsuleGeometry(.008,.08,4,8),steel,frame,V(MX+.05,.82,s*.035));
  const LX=.22,lead=s=>V(LX,sheer(T(LX))+.045,s*(well(LX)+.06));
  both(s=>{add('holepunkt',new THREE.BoxGeometry(.42,.014,.026),black,frame,lead(s).add(V(0,-.036)));add('holepunkt',new THREE.CylinderGeometry(.026,.026,.02,16).rotateX(PI/2),steel,frame,lead(s));
    tube('fockschot',[lead(s),V(-.05,sheer(T(-.05))+.02,s*(well(-.05)+.02)),V(-.12,.2,s*(sole(-.12)+.02)),V(-.3,FLOOR+.012,s*.4),V(-.62,FLOOR+.012,s*.36)],.006,rope.jib);
    const front=()=>{const c=jibPt(1,0);return V(max(c.x+.05,MX+.12),c.y+.0,s*.01)};
    line('fockschot',()=>s===st.side?jibPt(1,0):front(),()=>lead(s),.006,rope.jib,jibG);
    const w=add('fockschot',new THREE.CylinderGeometry(.006,.006,1,8),rope.jib,jibG),y=V(0,1);dyn.push(()=>{w.visible=s!==st.side;const p=jibPt(1,0),d=front().sub(p),l=d.length()||.001;w.position.copy(p).addScaledVector(d,.5);w.scale.set(1,l,1);w.quaternion.setFromUnitVectors(y,d.divideScalar(l))})});

  const rig={state:st,
    set(s={}){Object.assign(st,s);if(s.side==null&&s.boom!=null&&abs(st.boom)>.03)st.side=sign(st.boom);
      boom.rotation.y=st.boom;rudder.rotation.y=st.rudder;vane.rotation.y=-st.wind;board.rotation.z=-(1-st.board)*1.48;
      const up=st.main>.5,out=st.jibOut>.5;mainG.visible=up;for(const m of packed)m.visible=!up;jibG.visible=out;jibDown.visible=!out;for(const f of dyn)f()},
    harbour(){},boom,rudder,mainsail:mainG,jib:jibG};
  rig.set();
  return{group,frame,parts,rig,dims:{length:L,beam:1.7,draught:1.09,mast:TOP+.2,boom:GOOSE.y}};
}
