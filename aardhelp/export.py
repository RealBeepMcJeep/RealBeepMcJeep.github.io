import sqlite3, re, gzip,json,sys,collections
db=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
redirects=collections.defaultdict(list)
for topic,target in db.execute("select topic,substr(reason,7) from help_misses where reason like 'alias:%' order by topic"):
 redirects[target].append(topic)
docs=[]
for k,c,r,u,b,d in db.execute('select keywords,category,related,last_updated,body,body_decho from helps order by help_id'):
 assert not d or re.sub('<(?:r|[0-9]+,[0-9]+,[0-9]+)>','',d)==b
 if k!=k.strip() and db.execute("select 1 from helps where keywords=? and body=? and body_decho!=''",(k.strip(),b)).fetchone():continue
 a=re.findall(r"'(.+?)'(?= |$)|([^ ]+)",k)
 aliases=[(x or y).strip() for x,y in a]
 links=[x.strip().strip("'") for x in re.split(r'[,;]|\. +',r) if x.strip()]
 docs.append(dict(a=aliases,x=redirects[k],c=c.capitalize() if c!='OLC' else c,r=links,u=u,b=d or b))
with gzip.GzipFile('help.gz','wb',mtime=0) as f:f.write(json.dumps(docs,separators=(',',':'),ensure_ascii=False).encode())
counts=collections.Counter(a.lower() for h in docs for a in h['a'])
print(len(docs),len(counts),counts.most_common(14))
print([h['a'] for h in docs if "'" in h['a'][0]][:20])
print(sum(x.lower() in counts for h in docs for x in h['r']),sum(len(h['r']) for h in docs))
print('index',sum(k.lower() in counts for k, in db.execute('select keyword from help_index')))
print([h['a'] for h in docs if h['a'][0].lower()=='newguide-classes'])
