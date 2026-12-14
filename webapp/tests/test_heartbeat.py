"""Research Heartbeat: settings contract, daily beat, de-duplication, project relations, scheduler."""
from datetime import datetime, timezone
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import heartbeat_service as hb


def source(arxiv_id, title, version=1, abstract=""):
    return {"id": "S001", "title": title, "authors": ["A. Author", "B. Author"], "year_or_version": "2026",
            "url": f"https://arxiv.org/abs/{arxiv_id}v{version}", "abstract": abstract,
            "identifiers": {"doi": None, "arxiv_id": arxiv_id, "openalex_id": None}, "versions": [f"{arxiv_id}v{version}"]}


class FakeSearch:
    def __init__(self, sources):
        self.sources, self.queries = sources, []

    def arxiv(self, idea, query, provider, limit):
        self.queries.append(query)
        return {"search_log": [{"status": "success", "result_count": len(self.sources)}], "sources": list(self.sources)}

    def crossref(self, idea, query, year):
        return {"search_log": [{"status": "success", "result_count": 0}], "sources": []}


class HeartbeatTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Path(self.tmp.name) / "hb.db"
        self.fake = FakeSearch([source("2612.00001", "Sketching for randomized low-rank approximation"),
                                source("0909.4061", "Finding structure with randomness", version=3)])
        with patch.dict(os.environ, {"YANZHENG_DB_PATH": str(self.db)}):
            from app import create_app
        self.app = create_app(self.db, heartbeat_scheduler=False, heartbeat_searcher=self.fake.arxiv,
                              heartbeat_crossref_searcher=self.fake.crossref)
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def settings(self, **extra):
        body = {"enabled": True, "run_at": "08:30", "providers": ["arxiv", "crossref"],
                "interests": [{"label": "随机低秩逼近", "keywords": "randomized low-rank approximation"}]}
        return body | extra

    def test_settings_validation_rejects_unsafe_or_incomplete_input(self):
        bad = [
            self.settings(run_at="25:00"),
            self.settings(interests=[{"label": "纯中文", "keywords": "随机低秩"}]),
            self.settings(interests=[{"label": "注入", "keywords": "all:foo submittedDate:[1 TO 2]"}]),
            self.settings(interests=[]),
            self.settings(interests=[{"label": f"方向{i}", "keywords": "matrix sketching"} for i in range(7)]),
        ]
        for body in bad:
            with self.subTest(body=body):
                self.assertIn(self.client.put("/api/heartbeat/settings", json=body).status_code, (400, 422))
        ok = self.client.put("/api/heartbeat/settings", json=self.settings())
        self.assertEqual(ok.status_code, 200, ok.text)
        state = ok.json()
        self.assertTrue(state["settings"]["enabled"])
        self.assertEqual(state["settings"]["interests"][0]["label"], "随机低秩逼近")
        self.assertIsNotNone(state["scheduler"]["next_run"])
        self.assertEqual(self.client.post("/api/heartbeat/run", json={}).status_code, 200)

    def test_run_relates_new_version_to_cited_paper_and_never_repeats_items(self):
        created = self.client.post("/api/evaluation/tasks/task_a_rsvd/create", json={})
        self.assertEqual(created.status_code, 201, created.text)
        self.client.put("/api/heartbeat/settings", json=self.settings())
        first = self.client.post("/api/heartbeat/run", json={})
        self.assertEqual(first.status_code, 200, first.text)
        briefing = first.json()["briefing"]
        self.assertEqual(briefing["summary"]["new_count"], 2)
        self.assertIn("submittedDate:[", self.fake.queries[0])
        cited = next(i for i in briefing["items"] if i["key"] == "arxiv:0909.4061")
        self.assertTrue(cited["related_projects"] and cited["related_projects"][0]["needs_review"])
        self.assertIn("新版本", cited["related_projects"][0]["reasons"][0])
        self.assertEqual(briefing["items"][0]["key"], "arxiv:0909.4061")  # review items first
        second = self.client.post("/api/heartbeat/run", json={}).json()["briefing"]
        self.assertEqual(second["summary"]["new_count"], 0)
        state = self.client.get("/api/heartbeat").json()
        self.assertEqual(len(state["history"]), 2)
        self.assertEqual(self.client.get(f"/api/heartbeat/briefings/{briefing['id']}").json()["id"], briefing["id"])
        self.assertEqual(self.client.get("/api/heartbeat/briefings/missing").status_code, 404)

    def test_run_without_interests_is_rejected_and_failed_queries_are_reported(self):
        self.assertEqual(self.client.post("/api/heartbeat/run", json={}).status_code, 400)
        failing = lambda idea, query, provider, limit: {"search_log": [{"status": "failed", "result_count": 0, "error": "timeout"}], "sources": []}
        store = hb.HeartbeatStore(self.db)
        store.save_settings(store.settings() | self.settings())
        briefing = hb.run_heartbeat(self.app.state.store, store, searcher=failing, crossref_searcher=self.fake.crossref)
        self.assertEqual(briefing["summary"]["failed_count"], 1)
        self.assertEqual(briefing["summary"]["new_count"], 0)

    def test_scheduler_runs_once_per_day_after_the_configured_time(self):
        store = hb.HeartbeatStore(self.db)
        store.save_settings(store.settings() | self.settings())
        clock = {"now": datetime(2026, 12, 12, 8, 0)}
        scheduler = hb.Scheduler(self.app.state.store, store, clock=lambda: clock["now"],
                                 searcher=self.fake.arxiv, crossref_searcher=self.fake.crossref)
        self.assertIsNone(scheduler.tick())
        clock["now"] = datetime(2026, 12, 12, 8, 31)
        self.assertEqual(scheduler.tick()["trigger"], "scheduled")
        self.assertIsNone(scheduler.tick())
        self.assertEqual(store.settings()["last_run_date"], "2026-12-12")
        self.assertEqual(hb.next_run(store.settings(), clock["now"]), "2026-12-13 08:30")
        clock["now"] = datetime(2026, 12, 13, 9, 0)
        self.assertEqual(scheduler.tick()["summary"]["new_count"], 0)

    def test_disabled_settings_never_trigger(self):
        settings = {"enabled": False, "run_at": "08:30", "interests": [{"label": "x", "keywords": "matrix"}]}
        self.assertFalse(hb.due(settings, datetime(2026, 12, 12, 23, 0)))
        self.assertIsNone(hb.next_run(settings))


if __name__ == "__main__":
    unittest.main()
