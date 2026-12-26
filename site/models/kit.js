// Small geometry tools shared by the boat models. No DOM code.
// Boats are drawn with x forward, y up, z to starboard; each model turns that so the bow points to -z.
import * as THREE from 'three';

const {sin,cos,abs,sign,PI,min,max,pow}=Math;
const V=(x,y,z=0)=>new THREE.Vector3(x,y,z);
const lerp=(a,b,t)=>a+(b-a)*t;
const clamp=(x,a=0,b=1)=>min(b,max(a,x));
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)};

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

export {V,lerp,clamp,smooth,M,gridGeo,tubeGeo,poly,sag,foil,seams};
