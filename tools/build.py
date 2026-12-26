"""Builds site/data/topics.json and site/data/help.json from content/. Run: python3 tools/build.py"""
import json,re,os,glob
R=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..')
q=[i['id'] for i in json.load(open(f'{R}/site/data/questions.json',encoding='utf-8'))['questions']]
C={'b':'basis','s':'see','i':'binnen','g':'segeln'}
T=[];used=[]
for l in open(f'{R}/content/topics.txt',encoding='utf-8'):
    if l.startswith('#') or not l.strip(): continue
    i,g,de,en,tr,r,part,sim=[x.strip() for x in l.split('|')]
    ids=[]
    for p in r.split():
        a,_,b=p[1:].partition('-'); ids+=[f'{C[p[0]]}-{n}' for n in range(int(a),int(b or a)+1)]
    used+=ids; g,ge=g.split(' / '); T.append(dict(id=i,group=g,groupEn=ge,de=de,en=en,tr=tr,q=ids,**{k:v for k,v in(('part',part),('sim',sim)) if v!='-'}))
assert len(used)==len(set(used)),[x for x in used if used.count(x)>1]
assert set(used)==set(q),(set(q)-set(used),set(used)-set(q))
H={}
for f in glob.glob(f'{R}/content/help/*.txt'):
    c=os.path.basename(f)[:-4]
    for l in open(f,encoding='utf-8'):
        if l.strip():
            n,en,tr=l.rstrip('\n').split('|'); k=f'{c}-{n}'; assert k in q and k not in H,k; H[k]=[en,tr]
for f in glob.glob(f'{R}/content/help_de/*.txt'):
    c=os.path.basename(f)[:-4]
    for l in open(f,encoding='utf-8'):
        if l.strip(): n,de=l.rstrip('\n').split('|'); H[f'{c}-{n}'].append(de)
assert all(len(v)==3 for v in H.values()),'German help missing'
# English questions: content/en/*.txt, number|question|a|b|c|d, with [1] for the first picture in that text
D={i['id']:i for i in json.load(open(f'{R}/site/data/questions.json',encoding='utf-8'))['questions']}; E={}
def seg(t,src):
    pics=[x for x in src if not isinstance(x,str)]; out=[]; seen=[]
    for x in re.split(r'(\[\d\])',t):
        if re.fullmatch(r'\[\d\]',x): seen.append(int(x[1])); out.append(pics[seen[-1]-1])
        elif x.strip(): out.append(x)
    assert sorted(seen)==list(range(1,len(pics)+1)),t
    return out
for f in glob.glob(f'{R}/content/en/*.txt'):
    c=os.path.basename(f)[:-4]
    for l in open(f,encoding='utf-8'):
        if l.strip():
            n,*t=l.rstrip('\n').split('|'); k=f'{c}-{n}'; assert len(t)==5 and k not in E,k
            E[k]=dict(q=seg(t[0],D[k]['q']),a=[seg(x,y) for x,y in zip(t[1:],D[k]['a'])])
assert set(E)==set(q),'English questions missing'
for n,d in(('topics',T),('help',H),('en',E)): json.dump(d,open(f'{R}/site/data/{n}.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print(len(T),'topics',len(q),'questions',len(H),'with help; missing:',[x for x in q if x not in H][:10])

# parts of the boats: content/boat.txt and content/boat_de.txt -> site/data/boat.json
B=dict(groups=[],parts=[],videos={},boats=[],same=[],rows=[])
G={}
for l in open(f'{R}/content/boat_de.txt',encoding='utf-8'):
    if l.strip() and not l.startswith('#'): k,_,x=l.partition('|'); G[k.strip()]=x.strip()
for l in open(f'{R}/content/boat.txt',encoding='utf-8'):
    l=l.rstrip('\n')
    if l.startswith('#') or not l.strip(): continue
    f=[x.strip() for x in l.split('|')]
    if f[0]=='@': B['groups'].append(dict(id=f[1],de=f[2],en=f[3],tr=f[4])); continue
    if f[0]=='=': B['videos'][f[1]]=dict(id=f[2],title=f[3],by=f[4],len=f[5],note=f[6]); continue
    if f[0]=='*': B['boats'].append(dict(id=f[1],de=f[2],en=f[3],tr=f[4],model=f[5],parts=f[6].split())); continue
    if f[0]=='~': B['same'].append(f[1:3]); continue
    if f[0]=='!': B['rows'].append(dict(de=f[1],en=f[2],cells=[dict(de=a,en=b) for a,b in zip(f[3::2],f[4::2])])); continue
    assert len(f)==8,l
    ids=[]
    for p in f[6].split():
        a,_,b=p[1:].partition('-'); ids+=[f'{C[p[0]]}-{n}' for n in range(int(a),int(b or a)+1)]
    assert set(ids)<=set(q),l
    assert f[7] and all(v in B['videos'] for v in f[7].split()),l
    B['parts'].append(dict(id=f[0],group=B['groups'][-1]['id'],de=f[1],en=f[2],tr=f[3],help=dict(de=G[f[0]],en=f[4],tr=f[5]),q=ids,v=f[7].split()))
P=[p['id'] for p in B['parts']]
assert len(set(P))==len(P) and set(G)==set(P),set(G)^set(P)
assert set(B['videos'])=={v for p in B['parts'] for v in p['v']}
for b in B['boats']:
    want=set()
    for x in b['parts']: want|={p['id'] for p in B['parts'] if p['group']==x[1:-1]} if x[0]=='{' else {x}
    assert want<=set(P),want-set(P); b['parts']=[p for p in P if p in want]
assert all(len(r['cells'])==len(B['boats']) for r in B['rows'])
json.dump(B,open(f'{R}/site/data/boat.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print(len(P),'boat parts',{b['id']:len(b['parts']) for b in B['boats']},len(B['videos']),'videos')

# what goes with a question: parts from boat.json, lessons from the simulator -> site/data/links.json
LE={l['id']:l for l in json.load(open(f'{R}/site/sim/data/lessons.json',encoding='utf-8'))['lessons']}
name=lambda x:[x['de'],x['en'],x['tr']]
BO={b['id']:b['parts'] for b in B['boats']}; PA={}
for p in B['parts']:
    b=next(b for b in('yacht','jolle','opti') if p['id'] in BO[b]); PA[f"{b}/{p['id']}"]=name(p)
for t in T:
    if 'part' in t: b,p=t['part'].split('/'); assert p in BO[b],t; PA[t['part']]=name(next(x for x in B['parts'] if x['id']==p))
    assert t.get('sim','wende') in LE,t
ask={}
for i,l in LE.items():
    for k in dict.fromkeys(re.findall(r'"((?:basis|see|binnen|segeln)-\d+)"',json.dumps(l))): assert k in q,k; ask.setdefault(k,[]).append(i)
pq={}
for k in PA:
    for i in next(x for x in B['parts'] if x['id']==k.split('/')[1])['q']: pq.setdefault(i,[]).append(k)
json.dump(dict(lessons={i:name(l['title']) for i,l in LE.items()},parts=PA,ask=ask,pq=pq),open(f'{R}/site/data/links.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print(len(ask),'questions in the simulator,',len(pq),'with parts')
