"""Turn the official ELWIS question pages into site/data/questions.json.
usage: python3 parse_elwis.py <folder with bb,sb,ss,bi,bs .html> <site folder>"""
import re,sys,json,html,os,urllib.request,hashlib
src,site=sys.argv[1:3]
from html.parser import HTMLParser
class P(HTMLParser):
    def __init__(s):
        super().__init__(); s.items=[]; s.q=None; s.li=None; s.on=False; s.imgs=[]
    def add(s,x):
        if not s.on: return
        t=s.li if s.li is not None else (s.q['q'] if s.q else None)
        if t is None:
            s.pre=x; return
        if t and isinstance(x,str) and isinstance(t[-1],str): t[-1]+=x
        else: t.append(x)
    def handle_starttag(s,t,a):
        a=dict(a); c=a.get('class') or ''
        if t=='h1' and 'isFirstInSlot' in c: s.on=True
        if not s.on: return
        if t=='ol' and 'lowerLiteral' in c: s.inol=True
        elif t=='li' and s.q is not None: s.li=[]; s.q['a'].append(s.li)
        elif t=='img':
            s.add({'img':html.unescape(a['src']),'alt':a.get('alt','')})
        elif t=='br': s.add(' ')
        elif t=='div' and a.get('id') in('footer','navFooter'): s.on=False
    def handle_startendtag(s,t,a): s.handle_starttag(t,a)
    def handle_endtag(s,t):
        if t=='li': s.li=None
        if t=='ol' and s.on and s.q and s.q['a']: s.items.append(s.q); s.q=None
    def handle_data(s,d):
        if not s.on: return
        m=re.match(r'\s*(\d+)\.\s+(.*)',d,re.S)
        if s.q is None and m: s.q={'n':int(m[1]),'q':[],'a':[]}; d=m[2]
        elif s.q is None and re.fullmatch(r'\s*(\d+)\.\s*',d): s.q={'n':int(d.strip()[:-1]),'q':[],'a':[]}; return
        s.add(d)
def clean(seg):
    o=[]
    for x in seg:
        if isinstance(x,str):
            x=re.sub(r'\s+',' ',x)
            if x.strip(): o.append(x)
        else: o.append(x)
    if o and isinstance(o[0],str): o[0]=o[0].lstrip()
    if o and isinstance(o[-1],str): o[-1]=o[-1].rstrip()
    return o
def load(f):
    p=P(); p.feed(open(os.path.join(src,f+'.html'),encoding='utf-8').read())
    return [{'n':i['n'],'q':clean(i['q']),'a':[clean(a) for a in i['a']]} for i in p.items]
def fetch(u):
    ext=re.search(r'\.(gif|png|jpg|jpeg|svg)',u,re.I); 
    name=re.sub(r'[^A-Za-z0-9-]','',os.path.basename(u.split('?')[0]).rsplit('.',1)[0])[:40]+'-'+hashlib.md5(u.encode()).hexdigest()[:5]+'.'+(ext[1].lower() if ext else 'png')
    fp=os.path.join(site,'img',name)
    if not os.path.exists(fp): open(fp,'wb').write(urllib.request.urlopen(u,timeout=40).read())
    return 'img/'+name
D={k:load(k) for k in('bb','sb','ss','bi','bs')}
print({k:(len(v),v[0]['n'],v[-1]['n'],[i['n'] for i in v if len(i['a'])!=4]) for k,v in D.items()})
strip=lambda i:json.dumps([[x if isinstance(x,str) else 0 for x in s] for s in [i['q'],*i['a']]])
print('basic differ',[a['n'] for a,b in zip(D['bb'],D['sb']) if strip(a)!=strip(b)])
out=[]
for k,c in(('bb','basis'),('ss','see'),('bi','binnen'),('bs','segeln')):
    for i in D[k]:
        for s in [i['q'],*i['a']]:
            for x in s:
                if isinstance(x,dict): x['img']=fetch(x['img'])
        out.append({'id':f"{c}-{i['n']}",'cat':c,**i})
json.dump({'source':'www.elwis.de','edition':'2023-08-01','questions':out},open(os.path.join(site,'data/questions.json'),'w'),ensure_ascii=False,separators=(',',':'))
print(len(out),'q',len(os.listdir(site+'/img')),'img')
