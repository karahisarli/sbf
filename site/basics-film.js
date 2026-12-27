// Turns the steps of a manoeuvre (sim/data/manoeuvres.json) into the frames of a drawing seen from above. No DOM, so it can be tested in Node.
// The wind comes from the top (0 degrees). Headings run on past 180, so a gybe is 140 to 220. Angles + = starboard.
export const norm=a=>((a%360)+540)%360-180;
export const side=h=>Math.sin(h*Math.PI/180)>=0?1:-1;   // lee side for heading h: + = starboard
export const mix=(t,x)=>{if(x<=t[0][0])return t[0][1];for(let i=1;i<t.length;i++)if(x<=t[i][0]){const[a,b]=t[i-1],[c,d]=t[i];return b+(d-b)*(x-a)/(c-a)}return t.at(-1)[1]};
/** Boom angle for a well trimmed main, from the angle between bow and true wind. */
export const sheetAngle=a=>mix([[0,3],[33,8],[48,14],[90,40],[135,72],[180,82]],a);

const FPS=60,COURSE={'am-wind':48,'raumschots':140},START={'am-wind':66,'raumschots':108};
export function film(m,commands){
  const first=m.sequence[0].until.is,gybes=m.sequence.some(s=>s.until?.event==='gybe'),calls=m.sequence.some(s=>s.command==='ueber-die-fock');
  const near=(goal,h)=>{const s=side(h),base=goal*s;return h+norm(base-h)};          // same side, shortest way
  let h=START[first],x=0,y=0,v=1,rudder=0,full=false,jibSide=side(h),boom=side(h)*sheetAngle(Math.abs(norm(h))),jib=jibSide*sheetAngle(Math.abs(norm(h))),crew=-side(h),seat=side(h),tension=0;
  const frames=[],ends=[];
  const frame=()=>{
    const a=Math.abs(norm(h)),lee=side(h),dt=1/FPS,to=(c,w,k)=>c+(w-c)*(1-Math.exp(-dt*k));
    tension=to(tension,full?1:0,full?4:3);
    const want=lee*(sheetAngle(a)*(1-tension)+7*tension);boom=to(boom,want,Math.sign(boom)!==lee&&a>90?14:6);
    if(!calls)jibSide=lee;const angle=mix([[0,12],[48,18],[90,40],[140,58],[180,60]],a);jib=to(jib,jibSide*angle,5);
    const backed=jibSide!==lee;crew=to(crew,-seat*(a<120?1:.6),4);v=to(v,a<33?.55:1,1.5);
    const flap=Math.min(1,Math.max(0,(38-a)/12)),jibFlap=backed?(a<8?.7:0):flap*(jib*jibSide<0?0:1);
    x+=Math.sin(h*Math.PI/180)*v*dt;y-=Math.cos(h*Math.PI/180)*v*dt;
    frames.push({x,y,h,boom,jib,belly:Math.abs(boom)<4&&a<33?0:lee,jibBelly:lee,flap,jibFlap,rudder,crew});
  };
  for(const s of m.sequence){
    let goal=h,hold=1.1;const u=s.until||{},turning=u.event==='tack'||u.event==='gybe';
    if(s.command==='ueber-die-fock')jibSide=side(h);
    if(s.sheets?.main)full=s.sheets.main==='full-in';
    if(u.event==='tack')goal=-side(h)*20;
    else if(u.event==='gybe')goal=h+side(h)*48;
    else if(COURSE[u.is])goal=near(COURSE[u.is],h);
    else if(s.tiller==='stuetz')goal=near(COURSE.raumschots,h);
    if(!turning&&s.who==='helm'&&s.kind==='do')seat=side(h);                          // the crew changes sides once the boat is on the new tack
    const from=h,n=Math.round(FPS*Math.max(.9,Math.abs(goal-from)/(turning?26:30)));
    if(goal!==from){for(let i=1;i<=n;i++){const u=i/n,e=u*u*(3-2*u);h=from+(goal-from)*e;rudder=Math.sign(goal-from)*Math.sin(Math.PI*u);frame()}rudder=0}
    for(let i=0;i<hold*FPS*(goal===from?1:.5);i++)frame();
    if(s===m.sequence.at(-1))for(let i=0;i<FPS;i++)frame();
    ends.push(frames.length-1);
  }
  return{frames,ends};
}
