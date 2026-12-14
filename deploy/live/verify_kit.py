"""Exercise only an isolated VERITHEO final demo on loopback."""
import argparse, hashlib, json
from pathlib import Path

import httpx


def check(port,p,q,output):
    with httpx.Client(base_url=f'http://127.0.0.1:{port}',timeout=120,trust_env=False) as client:
        def request(path,data=None,binary=False):
            r=client.get(path) if data is None else client.post(path,json=data)
            if not r.is_success:
                raise ValueError(path,r.status_code,r.text[:400])
            return r.content if binary else r.json()
        identity=request('/stage-info')
        assert identity.get('competition_demo') is True and len(identity['stage_id'])==20
        assert b'<title>' in request('/live/',binary=True)
        project=request("/api/evaluation/tasks/task_a_rsvd/create",{})
        assert project["example_provenance"]["id"]=="task_a_rsvd"
        endpoint="/api/projects/"+project["id"]
        a=project["reading_notes"][1]["document_anchor"]
        pdf=request("/api/showcase/cases/a/paper",binary=True)
        assert hashlib.sha256(pdf).hexdigest()==a['file_sha256']
        fields={k:dict(use_template=True) for k in "data preprocessing parameters baseline metric split environment budget".split()}
        fields["parameters"]["anchor"]=a
        taskdata=request(endpoint+"/replications",dict(document_id=a["document_id"],first_page=26,last_page=27,
            target="Algorithm 4.4 · 幂迭代与相对误差",template="randomized_svd",fields=fields,config=dict(p_values=[p],q_values=[0,q])))
        task=next(t for t in taskdata['project']['replication_tasks'] if t['id']==taskdata['task_id'])
        assert not task["missing"]
        result=request(endpoint+"/replications/"+task["id"]+"/run",dict(revision=task["revision"],confirmed=True))
        run=next(t for t in result['experiments'] if t.get("replication_task_id")==task["id"])
        assert run["status"]=="success" and run["checks"]["passed"], run.get('error')
        assert len(run["groups"])==6 and run["metrics"]["randomized_run_count"]==18 and run["metrics"]["baseline_run_count"]==9
        print("Experiment",p,q,[(g['dataset_id'],g["q"],round(g['relative_error']['median'],5)) for g in run['groups']],flush=True)
        path=endpoint+"/experiments/"+run["id"]
        proposal=request(path+"/revision")
        for n,expected in [(45,"refuted"),(81,"passed")]:
            response=request(endpoint+"/lean/sketch",dict(template="grid_cardinality_check",claimed_total=n))
            s=response["sketch"]
            print("Lean",n,s['status'],s.get('error_code'),flush=True)
            assert s['status']==expected,s.get('error_code')
        request(path+"/revision",dict(text=proposal['suggestion'],revision=proposal['revision'],confirmed=True))
        draft=request(endpoint+"/weekly-reports/preview")
        assert any(i.get('run_id')==run['id'] for i in draft['items'])
        source="experiment/"+run["id"]
        data=request(endpoint+"/weekly-reports",dict(start=draft['start'],revision=draft['revision'],confirmed=True,
             selected=[i['key'] for i in draft['items'] if not i.get("example")],
             questions=[dict(text="误差改善来自更多的矩阵访问，还是更合适的采样宽度？",source=source)],
             plans=[dict(text=proposal["suggestion"],source=source,needs="统一计算预算与基线")]))
        report=data["weekly_reports"][-1]
        assert len(report["items"])>=4 and any(i.get('failed') for i in report["items"])
        output.mkdir(parents=True,exist_ok=True)
        for name,url,terms in [("report.md",endpoint+"/weekly-reports/"+report['id']+"/export",["refuted","passed",run["id"]]),
                   ("proof.tex",endpoint+"/decision-package?format=tex",["\\begin{document}","\\end{document}"]),
                   ("experiment.csv",path+"/export?format=csv",["relative_error"])]:
            raw=request(url,binary=True)
            (output/name).write_bytes(raw)
            assert all(k in raw.decode('utf-8-sig') for k in terms),[name,raw[:100]]
            print(name,len(raw),flush=True)
        print("Stage", identity["stage_id"],"ok",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("port",type=int)
    parser.add_argument("output",type=Path)
    parser.add_argument("--p",type=int,default=8)
    parser.add_argument("--q",type=int,default=1)
    args=parser.parse_args()
    check(args.port,args.p,args.q,args.output)
