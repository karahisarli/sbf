"""Builds site/data/topics.json and site/data/help.json from content/. Run: python3 tools/build.py"""
import json,re,os,glob
R=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..')
q=[i['id'] for i in json.load(open(f'{R}/site/data/questions.json',encoding='utf-8'))['questions']]
C={'b':'basis','s':'see','i':'binnen','g':'segeln'}
T=[];used=[]
for l in open(f'{R}/content/topics.txt',encoding='utf-8'):
    if l.startswith('#') or not l.strip(): continue
    i,g,de,en,tr,r=[x.strip() for x in l.split('|')]
    ids=[]
    for p in r.split():
        a,_,b=p[1:].partition('-'); ids+=[f'{C[p[0]]}-{n}' for n in range(int(a),int(b or a)+1)]
    used+=ids; T.append(dict(id=i,group=g,de=de,en=en,tr=tr,q=ids))
assert len(used)==len(set(used)),[x for x in used if used.count(x)>1]
assert set(used)==set(q),(set(q)-set(used),set(used)-set(q))
H={}
for f in glob.glob(f'{R}/content/help/*.txt'):
    c=os.path.basename(f)[:-4]
    for l in open(f,encoding='utf-8'):
        if l.strip():
            n,en,tr=l.rstrip('\n').split('|'); k=f'{c}-{n}'; assert k in q and k not in H,k; H[k]=[en,tr]
for n,d in(('topics',T),('help',H)): json.dump(d,open(f'{R}/site/data/{n}.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print(len(T),'topics',len(q),'questions',len(H),'with help; missing:',[x for x in q if x not in H][:10])
