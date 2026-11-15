import sys, json, re
# Usage: ev.py FILE [maxlen_text] [maxlen_tool] [mode]
path=sys.argv[1]
mt=int(sys.argv[2]) if len(sys.argv)>2 else 4000
mtool=int(sys.argv[3]) if len(sys.argv)>3 else 300
mode=sys.argv[4] if len(sys.argv)>4 else 'all'   # all | main | human
s=open(path).read()
i=s.index('{"ccr"')
j=s.rindex('</other-session')
d=json.loads(s[i:j].strip())['ccr']
print('has_more',d.get('has_more'),'first_id',d.get('first_id'),'last_id',d.get('last_id'),'n',len(d['data']))
def cut(t,n):
    t=str(t)
    return t if len(t)<=n else t[:n]+' …[+%d]'%(len(t)-n)
for e in d['data']:
    ts=e.get('created_at','')[11:19]
    kind=[k for k in e if k!='created_at'][0]
    body=e[kind]
    c=body.get('internal_anthropic_catchall',body)
    parent=c.get('parent_tool_use_id')
    sub='  [SUB %s]'%(c.get('task_description') or c.get('subagent_type') or '') if parent else ''
    if mode in('main','human') and parent: continue
    if kind=='result':
        print('%s RESULT%s: %s'%(ts,sub,cut(json.dumps({k:v for k,v in c.items() if k not in('usage','modelUsage')},ensure_ascii=False),mt)))
        continue
    msg=c.get('message',{})
    content=msg.get('content')
    if isinstance(content,str):
        print('%s %s%s TEXT: %s'%(ts,kind.upper(),sub,cut(content,mt)))
        continue
    if not content:
        if mode!='human': print('%s %s%s (no content) keys=%s'%(ts,kind.upper(),sub,list(c.keys())))
        continue
    for b in content:
        t=b.get('type')
        if t=='text':
            print('%s %s%s TEXT: %s'%(ts,kind.upper(),sub,cut(b.get('text',''),mt)))
        elif mode=='human':
            continue
        elif t=='thinking':
            pass
        elif t=='tool_use':
            print('%s %s%s TOOL_USE %s: %s'%(ts,kind.upper(),sub,b.get('name'),cut(json.dumps(b.get('input'),ensure_ascii=False),mtool)))
        elif t=='tool_result':
            cc=b.get('content')
            if isinstance(cc,list):
                cc=' '.join(x.get('text','') if isinstance(x,dict) else str(x) for x in cc)
            print('%s %s%s TOOL_RESULT: %s'%(ts,kind.upper(),sub,cut(cc,mtool)))
        else:
            print('%s %s%s %s'%(ts,kind.upper(),sub,t))
