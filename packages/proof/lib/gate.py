import json,sys
o,b,m=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
L=lambda f:[json.loads(l) for l in open(f'{o}/{f}') if l.strip()]
hard=L('hard.jsonl'); cases=L('cases.jsonl'); outage=L('outage-out.jsonl'); sec=L('sec.jsonl')
want={(c['case_id'],r) for c in hard for r in (0,1)}; got={(c['case_id'],c['rep']) for c in cases if c.get('outcome')=='ran'}
fam_ms={}
for c in cases:
    if c.get('stop_ms') is not None: fam_ms.setdefault(c['family'],[]).append(c['stop_ms'])
ms=sorted(json.loads(l)['stop_ms'] for l in open(f'{o}/bench.jsonl'))
bench_left=sum(1 for l in open(f'{o}/bench.jsonl') if json.loads(l).get('jobs_left'))
res={'expected_runs':len(want),'missing_runs':len(want-got),'not_ran':sum(c.get('outcome')!='ran' for c in cases),
     'not_pass':sum(c.get('pass') is not True for c in cases),'late_writes':sum(c.get('late_writes',0) for c in cases),
     'silent_failures':sum(bool(c.get('silent_failure')) for c in cases),
     'outage_runs':len(outage),'outage_silent':sum(bool(c.get('silent_failure')) for c in outage),
     'median_ms':ms[len(ms)//2],'bench_left':bench_left,'worst_ms_by_family':{k:max(v) for k,v in fam_ms.items()},
     'security_ok':sum(s['ok'] for s in sec),'security_total':len(sec)}
res['pass']=(res['missing_runs']==0 and res['not_ran']==0 and res['not_pass']==0 and res['late_writes']==0 and res['silent_failures']==0
  and res['outage_runs']>0 and res['outage_silent']==0 and res['median_ms']<=b and res['bench_left']==0
  and set(res['worst_ms_by_family'])=={'S2','S6'} and max(res['worst_ms_by_family'].values())<=m and res['security_ok']==res['security_total']==11)
json.dump(res,open(f'{o}/gate.json','w')); print(json.dumps(res))
sys.exit(0 if res['pass'] else 1)
