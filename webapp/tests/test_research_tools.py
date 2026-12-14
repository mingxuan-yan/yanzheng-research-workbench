"""Coverage for paper → checklist → executed result → decision and weekly report."""
import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import briefing_service
import engine
import experiments
import storage
from app import create_app
from test_experiments import SMALL, selected_project
from test_research_journey import search_record

PAPER = """测试样本𠀀。
数据集为合成矩阵。预处理采用中心化。目标秩 k=2。
基线为精确截断 SVD。评价指标为相对误差。结果为 12.5%。
We split the problem into two stages."""
MICRO = {
    "convex_opt": {"condition_numbers": [10], "dim": 20, "steps": 20},
    "lora_rank": {"lora_ranks": [2, 4], "d_model": 32},
    "nystrom_kernel": {"landmarks": [6], "n_samples": 60},
}


class ResearchToolsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="replication-")
        self.addCleanup(folder.cleanup)
        self.app = create_app(Path(folder.name) / "test.db", heartbeat_scheduler=False)
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)
        project = selected_project()
        self.pid = project["id"]
        self.base = "/api/projects/" + self.pid
        self.store = self.app.state.store
        search = search_record(project["intake_form"]["initial_idea"], "SVD")
        engine.add_literature_search(project, search)
        self.store.create(project)
        uploaded = self.client.post(self.base + "/documents", params={
            "run_id": search["id"], "source_id": "S001", "filename": "fixture.md", "binding_confirmed": "true"
        }, content=PAPER.encode(), headers={"Content-Type": "application/octet-stream"})
        self.assertLess(uploaded.status_code, 300, uploaded.text[:200])
        self.doc = self.store.get(self.pid)["paper_documents"][0]
        self.scope = {"document_id": self.doc["id"], "target": "测试中的 SVD 误差"}
        self.candidates = self.post("/replications/extract", self.scope)["candidates"]

    def post(self, path, body, status=200):
        result = self.client.post(self.base + path, json=body)
        self.assertEqual(result.status_code, status, result.text[:300])
        return result.json()

    def draft(self, template="randomized_svd"):
        return self.scope | {"template": template, "config": SMALL if template == "randomized_svd"
                             else MICRO[template] | {"repeats": 1}, "fields": {
                                 key: {"anchor": rows[0]} if rows else {"use_template": True}
                                 for key, rows in self.candidates.items()}}

    def run_task(self, template="randomized_svd"):
        task = self.post("/replications", self.draft(template))["project"]["replication_tasks"][-1]
        return self.post("/replications/" + task["id"] + "/run", {"revision": task["revision"], "confirmed": True})

    def test_extraction_exact_unicode_fields_and_missing_conditions(self):
        for field in ("data", "preprocessing", "parameters", "baseline", "metric", "result"):
            a = self.candidates[field][0]
            self.assertEqual(a["quote"], PAPER[a["start"]:a["end"]])
            self.assertEqual(a["page_sha256"], self.doc["pages"][0]["text_sha256"])
        for field in ("split", "environment", "budget"):
            self.assertFalse(self.candidates[field])
        self.post("/replications/extract", self.scope | {"first_page": 2}, 400)
        self.post("/replications/extract", self.scope | {"document_id": "elsewhere"}, 400)
        self.assertNotIn("replication_tasks", self.store.get(self.pid))
        for key, value in (("start", 0), ("file_sha256", "0" * 64), ("quote", "替换过的引文")):
            data = copy.deepcopy(self.draft())
            data["fields"]["data"]["anchor"][key] = value
            self.post("/replications", data, 400)

    def test_confirmation_gates_stale_tasks_and_parameters(self):
        for invalid in ({"template": "custom"}, {"config": {"script": "file"}}, {"config": {"repeats": 999}}):
            self.post("/replications", self.draft() | invalid, 400)
        data = self.draft()
        data["fields"]["split"] = {}
        task = self.post("/replications", data)["project"]["replication_tasks"][0]
        self.assertEqual(task["missing"], ["split"])
        run = "/replications/" + task["id"] + "/run"
        confirm = {"confirmed": True, "revision": task["revision"]}
        with patch.object(experiments, "run", side_effect=AssertionError("should not be invoked")):
            self.post(run, confirm, 400)
            data.update(id=task["id"], revision=task["revision"])
            data["fields"]["split"]["supplement"] = "合成矩阵，不划分训练集"
            saved = self.post("/replications", data)["project"]["replication_tasks"][0]
            self.post("/replications", data, 400)
            self.post(run, confirm, 400)
            confirm["revision"] = saved["revision"]
            self.post(run, confirm | {"confirmed": False}, 400)
            self.post(run, confirm | {"config": {}}, 400)
            self.store.update(self.pid, lambda p: p["direction_map"].update(stage="directions_ready"))
            self.post(run, confirm, 400)

    def test_real_workers_all_four_and_exported_measurements(self):
        workspace = self.client.get(self.base + "/replications").json()
        self.assertEqual(len(workspace["templates"]), 4)
        for template in ("randomized_svd", *MICRO):
            project = self.run_task(template)
            run, task = project["experiments"][-1], project["replication_tasks"][-1]
            self.assertEqual(run["status"], "success", run.get("error"))
            self.assertEqual(run["replication_task_id"], task["id"])
            self.assertIn(f'{len(run["groups"])} 组', task["local"]["budget"])
            self.assertIn(f'= {len(run["rows"])} 次', task["local"]["budget"])
            self.post("/replications/" + task["id"] + "/run", {"revision": task["revision"], "confirmed": True}, 400)
            csv = self.client.get(self.base + f'/experiments/{run["id"]}/export?format=csv')
            self.assertIn(run["id"], csv.text)
            path = f'/replications/{task["id"]}/comparisons'
            body = {"original": "12.5%", "group": 0, "note": "测试用同口径数值，核对指标", "comparable": True}
            self.post(path, body | {"original": "12.5"}, 400)
            self.post(path, body | {"original": "9"}, 400)
            self.post(path, body | {"group": -1}, 400)
            result = self.post(path, body)["replication_tasks"][-1]["comparisons"][0]
            expected = (run["groups"][0].get("primary") or run["groups"][0]["relative_error"])["median"]
            self.assertAlmostEqual(result["difference"], expected - 0.125)
        tex = self.client.get(self.base + "/decision-package?format=tex")
        self.assertEqual(tex.status_code, 200)
        self.assertIn("实验、复现与核验记录", tex.text)
        self.assertIn("12.5\\%", tex.text)
        self.assertIn("字符 [", tex.text)

    def test_confirmed_revision_enters_plan_and_prevents_replay(self):
        run = self.run_task()["experiments"][0]
        path = "/experiments/" + run["id"] + "/revision"
        proposal = self.client.get(self.base + path).json()
        body = {"revision": proposal["revision"], "confirmed": True, "text": "固定目标秩，先核对访问次数"}
        self.assertNotIn("experiment_revisions", self.store.get(self.pid))
        self.post(path, body | {"confirmed": False}, 400)
        project = self.post(path, body)
        self.post(path, body, 400)
        self.assertIn(body["text"], engine.render_plan(project))
        self.assertIn(body["text"], engine.render_decision_package(project))
        self.assertTrue(any(i["label"] == "实验方案修订" for i in briefing_service.draft(project)["items"]))
        self.store.update(self.pid, engine.reopen_project)
        self.assertEqual(self.client.get(self.base + path).status_code, 400)

    def test_failed_worker_is_historical_not_a_numerical_result(self):
        with patch.object(experiments.subprocess, "run", side_effect=OSError("test")):
            p = self.run_task()
        task = p["replication_tasks"][0]
        self.assertEqual(task["status"], "failed")
        self.post(f'/replications/{task["id"]}/comparisons', {"note": "no run", "group": 0}, 400)
        self.assertTrue(any(i["failed"] for i in briefing_service.draft(p)["items"]))
        ledger = self.client.get("/api/pitfalls").json()
        self.assertEqual(ledger["category_counts"]["experiment_failed"], 1)

    def test_weekly_brief_rejects_fake_sources_stale_versions_and_restores(self):
        run = self.run_task()["experiments"][0]
        path = "/weekly-reports"
        def preview():
            return self.client.get(self.base + path + "/preview").json()
        old = preview()
        self.post(f'/experiments/{run["id"]}/observations', {"condition": "谱间隙变小", "reason": "子空间不稳定"})
        self.assertEqual(self.client.get("/api/pitfalls").json()["category_counts"]["experiment_observation"], 1)
        draft = preview()
        self.assertTrue(draft["plans"][0]["needs"])
        keys = [r["key"] for r in draft["items"]]
        payload = {"confirmed": True, "start": draft["start"], "selected": keys, "questions": draft["questions"],
                   "plans": draft["plans"], "revision": draft["revision"]}
        for change in ({"selected": ["experiment/unknown"]}, {"questions": [{"text": "?", "source": "unknown"}]},
                       {"selected": []}, {"confirmed": False}, {"revision": old["revision"]}):
            self.post(path, payload | change, 400)
        saved = self.post(path, payload | {"items": [{"summary": "虚构记录"}]})["weekly_reports"][0]
        md = self.client.get(self.base + path + f'/{saved["id"]}/export')
        self.assertIn("谱间隙变小", md.text)
        self.assertIn("子空间不稳定", md.text)
        self.assertNotIn("虚构记录", md.text)
        self.assertIn(run["id"], md.text)
        self.assertIn("下周计划", md.text)
        backup = self.client.get("/api/backups/export")
        self.assertEqual(backup.status_code, 200, backup.text[:200])
        project = storage.restored_projects(storage.parse_backup(backup.content))[0]
        storage.validate_project(project)
        self.assertEqual(project["weekly_reports"][0]["items"], saved["items"])
        self.assertTrue(project["weekly_reports"][0]["backup_restore"])
        self.assertTrue(project["replication_tasks"][0]["backup_restore"])
        tampered = copy.deepcopy(project)
        tampered["weekly_reports"][0]["items"][0]["summary"] = "虚构内容"
        with self.assertRaises(ValueError):
            storage.validate_project(tampered)
        project["replication_tasks"][0]["run_id"] = "unrelated"
        with self.assertRaises(ValueError):
            storage.validate_project(project)

    def test_beijing_week_edges_notes_revisions_and_lean(self):
        p = self.store.get(self.pid)
        p["reading_notes"] = [
            {"id": str(i), "run_id": self.doc["run_id"], "source_id": self.doc["source_id"], "content": "阅读摘记",
             "checked_at": stamp, "confirmed": i != 4, "origin": "curated_example" if i == 2 else "user_attested"}
            for i, stamp in enumerate(("2026-12-06T15:59:59Z", "2026-12-06T16:00:00Z", "2026-12-13T15:59:59Z",
                                       "2026-12-13T16:00:00Z", "2026-12-10T12:00:00Z"))]
        p["history"] = [{"id": "x", "action": "skill_workflow_proposal_accepted", "summary": "方案更新",
                         "created_at": "2026-12-09T10:10:00+08:00", "revision_note": "核对协议"}]
        p["lean_sketch_runs"] = [{"id": "bad-total", "status": "refuted", "statement": "3 * 3 * 3 * 3 = 45",
                                  "template_title": "参数组数", "created_at": "2026-12-09T10:20:00+08:00"}]
        brief = briefing_service.draft(p, "2026-12-10")
        self.assertEqual(brief["start"], "2026-12-07")
        self.assertEqual(brief["end"], "2026-12-13")
        self.assertEqual([i["key"] for i in brief["items"]], ["reading/2", "sketch/bad-total", "event/x", "reading/1"])
        self.assertTrue(brief["items"][0]["example"])
        self.assertTrue(brief["items"][1]["failed"])
        self.assertEqual(brief["items"][2]["detail"], "核对协议")

    def test_long_and_empty_report_inputs(self):
        self.assertEqual(self.client.get(self.base + "/weekly-reports/preview?day=bad").status_code, 400)
        blank = briefing_service.draft(self.store.get(self.pid), "2020-01-01")
        self.assertEqual(blank["items"], [])
        payload = {"confirmed": True, "start": blank["start"], "revision": blank["revision"], "selected": []}
        self.post("/weekly-reports", payload, 400)
        self.post("/weekly-reports", payload | {"questions": [{"source": "project", "text": "a" * 301}]}, 400)
        saved = self.post("/weekly-reports", payload | {"questions": [{"source": "project", "text": "如何选基线？"}]})
        self.assertEqual(saved["weekly_reports"][0]["items"], [])

    def test_lean_parameter_results_enter_report_and_ledger_without_fixed_case_credit(self):
        for status, polarity, total in (("passed", "claim", 81), ("refuted", "negation", 45)):
            sketch = {"id": "sketch-" + status, "created_at": engine.now(), "template_title": "组数核对",
                      "statement": f"3 * 3 * 3 * 3 = {total}", "status": status, "checked_polarity": polarity,
                      "schema_version": "lean-sketch-run-v2", "trust": {"passed": True, "audit_completed": True},
                      "execution": {"case_started": True, "exit_code": 0}}
            with patch("lean_sketch_service.verify_sketch", return_value=sketch):
                result = self.post("/lean/sketch", {"claimed_total": total})
        summary = result["validation_report"]["lean_summary"]
        self.assertEqual(summary["trusted_fixed_case_passes"], 0)
        self.assertEqual(summary["parameter_passes"], 1)
        self.assertEqual(summary["parameter_refutations"], 1)
        self.assertEqual(self.client.get("/api/pitfalls").json()["category_counts"]["lean_refutation"], 1)
        brief = briefing_service.draft(self.store.get(self.pid))
        self.assertTrue(any(row["failed"] and "= 45" in row["summary"] for row in brief["items"]))
