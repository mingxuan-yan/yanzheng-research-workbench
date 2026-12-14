"""Generate replay records using only public benchmark A, versioned data and fixed experiments."""
import json, sys, os, tempfile, hashlib
from pathlib import Path
here=Path(__file__).resolve().parent
root=here.parents[1]
sys.path.insert(0,str(root/"webapp"))
def main(dir):
    os.environ.update(YANZHENG_COMPETITION_DEMO="1",YANZHENG_HEARTBEAT_SCHEDULER="0",YANZHENG_DB_PATH=str(dir/"road.sqlite"))
    import benchmark_service, micro_experiments as me, falsification_service as fs
    project=benchmark_service.create_task_project("task_a_rsvd")
    pr=fs.run_falsification_probes(project)
    red=fs.run_red_team_challenge(project,None,False)
    print(list(red),flush=True)
    print([p["observed_metrics"] for p in pr["probes"]])
    path=root/'webapp/competition_data'
    run=json.loads((path/'run.json').read_bytes())
    csv=(path/'results.csv').read_bytes()
    assert run["algorithm_runs"]==540 and hashlib.sha256(csv).hexdigest()==run["results_sha256"]
    lib={"results":csv.decode('utf-8-sig'),"probes":pr,"red":red,"templates":[]}
    for tid,key,levels in [
        ('convex_opt','steps',[40,80,120]),
        ('lora_rank','noise_std_pct',[5,12,24]),
        ('nystrom_kernel','rbf_gamma_tenths',[2,5,10])]:
        items=[]
        for v in levels:
            cfg={"template":tid,key:v}
            if tid=='convex_opt':cfg.update(condition_numbers=[50])
            if tid=='nystrom_kernel':cfg.update(landmarks=[10,30])
            r=me.run(project,cfg)
            assert r["status"]=="success" and r['checks']['passed'],r.get('error')
            items.append(dict(cfg=cfg,level=v,created_at=r["created_at"],groups=r["groups"],csv=me.export_csv(r)))
            print(tid,v,len(r['groups']),len(r["rows"]),flush=True)
        lib['templates'].append(items)
        print([(e['dataset_name'],e['setting'],e['primary_label']) for e in items[1]['groups']],flush=True)
    (here/"assets/road-data.js").write_text("window.VERITHEO_ROAD="+json.dumps(lib,ensure_ascii=False,separators=(',',':'),allow_nan=False).replace("</","<\\/")+";\n",encoding='utf8')
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as t:main(Path(t))
