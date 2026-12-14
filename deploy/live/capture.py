"""Build the explicitly marked offline rehearsal from public Task A and actual local runs."""
import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "webapp"))


def capture(directory, brief):
    os.environ.update(YANZHENG_COMPETITION_DEMO="1", YANZHENG_HEARTBEAT_SCHEDULER="0",
                      YANZHENG_DB_PATH=str(directory / "capture.db"))
    import benchmark_service
    import experiments
    import replication_service as rs
    import briefing_service as bs
    import lean_sketch_service
    beat = json.loads(brief.read_bytes())
    assert len(beat["items"]) == beat["summary"]["new_count"] and beat["items"]
    assert all(i["url"].startswith(("https://doi.org/", "https://arxiv.org/")) for i in beat["items"])
    sketches = {}
    for total, verdict in [(45,"refuted"), (81,"passed")]:
        record=lean_sketch_service.verify_sketch({"template":"grid_cardinality_check","claimed_total":total})
        if record["status"] != verdict:
            raise RuntimeError(f'Lean {total} {record["status"]} {record.get("error_code")}')
        sketches[str(total)]=record
        print("Lean",total,verdict,record["duration_ms"],flush=True)
    demo={"at":datetime.now(timezone.utc).isoformat(), "heartbeat":beat,"proofs":sketches,"runs":{}}
    for p in [4,8,16]:
        for q in [1,2]:
            project=benchmark_service.create_task_project("task_a_rsvd")
            doc=project["paper_documents"][0]
            anchors=[n["document_anchor"] for n in project["reading_notes"]]
            assert [a["page"] for a in anchors]==[26,27]
            if not demo.get("paper"):
                demo.update(paper={"anchors":anchors,"title":project["literature_searches"][0]["sources"][0]["title"]},
                            directions=[dict(title=t["title"],question=t["question"]) for t in project["direction_map"]["topics"]])
            config=experiments.defaults() | {"p_values":[p],"q_values":[0,q]}
            fields={k:{"use_template":True} for k in rs.FIELDS if k!="result"}
            fields["parameters"].update(anchor=anchors[1])
            task=rs.save(project,{"config":config,"template":"randomized_svd","fields":fields,"document_id":doc["id"],
                                  "first_page":26,"last_page":27,"target":"Algorithm 4.4 · 幂迭代与相对误差"})
            run,stamp=rs.execute(project,task["id"],{"confirmed":True,"revision":task["revision"]})
            assert run["status"]=="success" and run["metrics"]["randomized_run_count"]==18
            rs.attach(project, task["id"], task["revision"],run,stamp)
            project["lean_sketch_runs"]=list(sketches.values())
            proposal=bs.revision_preview(project,run["id"])
            bs.accept_revision(project,run["id"],{"revision":proposal["revision"],"confirmed":True,"text":proposal["suggestion"]})
            draft=bs.draft(project)
            selected=[row["key"] for row in draft["items"] if not row.get("example")]
            source="experiment/"+run["id"]
            plans=[{"source":source,"text":proposal["suggestion"],"needs":"统一计算预算与基线"}]
            questions=[{"source":source,"text":"误差改善来自更多的矩阵访问，还是更合适的采样宽度？"}]
            bs.confirm(project,{"revision":draft["revision"],"start":draft["start"],"selected":selected,
                                "confirmed":True,"plans":plans,"questions":questions})
            report=project["weekly_reports"][-1]
            demo["runs"][f"{p}_{q}"]={"run":run,"csv":experiments.export_csv(run),"report":bs.markdown(report),
                 "revision":proposal["suggestion"],"tex":benchmark_service.render_decision_package_latex(project),
                 "questions":questions,"plans":plans,"items":report["items"],"start":draft["start"],"end":draft["end"]}
            print("rSVD",p,q,len(run["groups"]),len(run["rows"]),flush=True)
    payload=json.dumps(demo,ensure_ascii=False,allow_nan=False,separators=(",",":")).replace("</","<\\/")
    (HERE/"assets/history.js").write_text("window.VERITHEO_CAPTURE="+payload+";\n",encoding="utf-8")

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("brief",type=Path,help="Snapshot from a real public heartbeat run")
    args=parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        capture(Path(folder),args.brief)
