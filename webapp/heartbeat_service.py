"""Research Heartbeat: a daily literature watch over the directions a researcher follows.

Each beat queries arXiv (submission-date window) and Crossref (current publication year)
for every followed direction, keeps only papers not reported before, relates them to the
saved projects, and stores a briefing. Relations are keyword/identifier matches meant to
prompt a human re-check; they are not claims about paper content.
"""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import re
import sqlite3
import threading
import uuid

import literature_service

MAX_INTERESTS = 6
MAX_BRIEFINGS = 30
MAX_SEEN = 3000
MAX_ITEMS = 24
ARXIV_WINDOW_DAYS = 3
PROVIDERS = ("arxiv", "crossref")
RUN_AT = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
STOP = set("""about above after again against also among analysis approach based being between both
could data does during each from further have having into large learning method methods model models
more most new novel only other over paper problem problems propose proposed results show some such than
that their them then there these they this those through under using very what when where which while
with within without would""".split())
_RUN_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _now():
    return datetime.now(timezone.utc)


def _iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds")


def run_lock(path) -> threading.Lock:
    with _LOCKS_GUARD:
        return _RUN_LOCKS.setdefault(str(Path(path).resolve()), threading.Lock())


class HeartbeatStore:
    """Two small tables beside the project tables; no project rows are modified."""

    def __init__(self, path):
        self.path = Path(path).resolve()
        with self._session() as c:
            c.execute("CREATE TABLE IF NOT EXISTS heartbeat_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            c.execute("CREATE TABLE IF NOT EXISTS heartbeat_briefings (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, body TEXT NOT NULL)")

    def _session(self):
        connection = sqlite3.connect(self.path, timeout=15)
        connection.execute("PRAGMA busy_timeout=15000")
        return _Tx(connection)

    def _get(self, key, default):
        with self._session() as c:
            row = c.execute("SELECT value FROM heartbeat_state WHERE key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def _put(self, key, value):
        with self._session() as c:
            c.execute("INSERT INTO heartbeat_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                      (key, json.dumps(value, ensure_ascii=False)))

    def settings(self):
        base = {"enabled": False, "run_at": "08:30", "interests": [], "providers": list(PROVIDERS),
                "updated_at": None, "last_run_date": None, "last_run_at": None}
        return base | self._get("settings", {})

    def save_settings(self, settings):
        self._put("settings", settings)
        return self.settings()

    def mark_run(self, local_date, at):
        current = self.settings()
        current.update(last_run_date=local_date, last_run_at=at)
        self._put("settings", current)

    def seen(self):
        return self._get("seen", [])

    def add_seen(self, keys):
        merged = list(dict.fromkeys(self.seen() + list(keys)))[-MAX_SEEN:]
        self._put("seen", merged)

    def add_briefing(self, briefing):
        with self._session() as c:
            c.execute("INSERT INTO heartbeat_briefings (id, created_at, body) VALUES (?, ?, ?)",
                      (briefing["id"], briefing["created_at"], json.dumps(briefing, ensure_ascii=False)))
            c.execute("DELETE FROM heartbeat_briefings WHERE id NOT IN "
                      "(SELECT id FROM heartbeat_briefings ORDER BY created_at DESC LIMIT ?)", (MAX_BRIEFINGS,))

    def briefings(self, limit=14):
        with self._session() as c:
            rows = c.execute("SELECT body FROM heartbeat_briefings ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
        return [json.loads(row[0]) for row in rows]

    def briefing(self, briefing_id):
        with self._session() as c:
            row = c.execute("SELECT body FROM heartbeat_briefings WHERE id = ?", (briefing_id,)).fetchone()
        if row is None:
            raise KeyError(briefing_id)
        return json.loads(row[0])


class _Tx:
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, kind, *_):
        try:
            if kind is None:
                self.connection.commit()
            else:
                self.connection.rollback()
        finally:
            self.connection.close()
        return False


def validate_settings(payload, previous=None):
    if not isinstance(payload, dict):
        raise ValueError("心跳设置格式不正确。")
    previous = previous or {}
    enabled = payload.get("enabled", False)
    run_at = str(payload.get("run_at", "08:30")).strip()
    providers = payload.get("providers") or list(PROVIDERS)
    interests = payload.get("interests", [])
    if not isinstance(enabled, bool):
        raise ValueError("请用开关设置是否每天自动运行。")
    if not RUN_AT.match(run_at):
        raise ValueError("每日运行时间应为 HH:MM，例如 08:30。")
    if not isinstance(providers, list) or not providers or any(p not in PROVIDERS for p in providers):
        raise ValueError("检索来源只能选择 arXiv 与 Crossref。")
    if not isinstance(interests, list) or len(interests) > MAX_INTERESTS:
        raise ValueError(f"最多关注 {MAX_INTERESTS} 个方向。")
    old = {i.get("label"): i.get("id") for i in previous.get("interests", [])}
    cleaned, labels = [], set()
    for item in interests:
        if not isinstance(item, dict):
            raise ValueError("关注方向格式不正确。")
        label = str(item.get("label", "")).strip()
        keywords = re.sub(r"\s+", " ", str(item.get("keywords", "")).strip())
        if not 1 <= len(label) <= 40:
            raise ValueError("方向名称应为 1—40 字。")
        if not 2 <= len(keywords) <= 120:
            raise ValueError(f"「{label}」的检索关键词应为 2—120 字。")
        if not re.search(r"[A-Za-z]", keywords):
            raise ValueError(f"「{label}」请至少填写一个英文关键词：arXiv 与 Crossref 以英文题录为主。")
        if re.search(r"[\\\"<>{}]|(?:\b(?:all|ti|au|abs|cat|id|submittedDate):)", keywords):
            raise ValueError(f"「{label}」的关键词请只填写普通词语，不要包含检索语法或特殊符号。")
        if label in labels:
            raise ValueError(f"方向「{label}」重复。")
        labels.add(label)
        cleaned.append({"id": old.get(label) or uuid.uuid4().hex[:12], "label": label, "keywords": keywords})
    if enabled and not cleaned:
        raise ValueError("开启每日心跳前，请先添加至少一个关注方向。")
    return {"enabled": enabled, "run_at": run_at, "providers": [p for p in PROVIDERS if p in providers],
            "interests": cleaned, "updated_at": _iso(_now())}


def _tokens(text):
    words = re.findall(r"[a-z][a-z0-9\-]{3,}", str(text or "").lower())
    return {(w[:-1] if len(w) > 5 and w.endswith("s") and not w.endswith("ss") else w) for w in words if w not in STOP}


def _arxiv_base(source):
    ident = (source.get("identifiers") or {}).get("arxiv_id") or ""
    return re.sub(r"v\d+$", "", str(ident).lower()) or None


def paper_key(source):
    ids = source.get("identifiers") or {}
    if _arxiv_base(source):
        return "arxiv:" + _arxiv_base(source)
    if ids.get("doi"):
        return "doi:" + str(ids["doi"]).lower()
    return "title:" + re.sub(r"\W+", " ", str(source.get("title", "")).lower()).strip()


def _project_sources(project):
    for run in project.get("literature_searches", []) or []:
        for source in run.get("sources", []) or []:
            yield run.get("id"), source


def _project_text(project):
    record = project.get("direction_map") or {}
    parts = [project.get("title"), record.get("initial_idea")]
    for topic in record.get("topics", []) or []:
        parts += [topic.get("title"), topic.get("question"), topic.get("known_work")]
    parts += [s.get("title") for _, s in _project_sources(project)]
    return " ".join(str(p) for p in parts if p)


def relate(paper, interest, projects):
    paper_tokens = _tokens(paper.get("title", ""))
    paper_base = _arxiv_base(paper)
    interest_tokens = _tokens(interest["keywords"])
    related = []
    for project in projects:
        noted = {(n.get("run_id"), n.get("source_id")) for n in project.get("reading_notes", []) or []}
        reasons, review = [], False
        for run_id, source in _project_sources(project):
            base = _arxiv_base(source)
            if paper_base and base == paper_base:
                reasons.append(f"已引用的 arXiv:{base} 出现新版本")
                review = True
                break
            shared = {t for t in paper_tokens & _tokens(source.get("title")) if len(t) >= 5}
            if len(shared) >= 2:
                reasons.append(f"与已收录文献《{str(source.get('title', ''))[:48]}》主题接近")
                review = review or (run_id, source.get("id")) in noted
                break
        text = _project_text(project)
        project_tokens = _tokens(text)
        if interest["label"] in text or (interest_tokens and len(interest_tokens & project_tokens) >= min(2, len(interest_tokens))):
            reasons.append(f"课题内容涉及关注方向「{interest['label']}」")
        if reasons:
            related.append({"project_id": project["id"], "project_title": project.get("title", ""),
                            "reasons": reasons, "needs_review": review})
    return related[:4]


def _search(interest, provider, since, until, searcher, crossref_searcher):
    idea = f"研究心跳 · {interest['label']}"
    if provider == "arxiv":
        terms = literature_service._client.arxiv_query(interest["keywords"])
        query = f"({terms}) AND submittedDate:[{since:%Y%m%d%H%M} TO {until:%Y%m%d%H%M}]"
        return searcher(idea, query, "arxiv", 5)
    return crossref_searcher(idea, interest["keywords"], until.year)


def _crossref_this_year(idea, query, year):
    try:
        record = literature_service.run_search(idea, [query], ["crossref"], limit=5, year_from=year, year_to=year,
                                               timeout=12, retries=0, mailto=None, api_key=None)
        if literature_service.validate(record):
            raise ValueError("invalid record")
        return record
    except Exception:
        return literature_service._failed(idea, query, "crossref", 5, "Crossref 检索未生成有效记录，请稍后重试。")


def run_heartbeat(project_store, heartbeat_store, *, trigger="manual", now=None, local_now=None,
                  searcher=None, crossref_searcher=None):
    """Execute one beat. Network calls happen outside SQLite transactions."""
    searcher = searcher or literature_service.search
    crossref_searcher = crossref_searcher or _crossref_this_year
    lock = run_lock(heartbeat_store.path)
    if not lock.acquire(blocking=False):
        raise RuntimeError("研究心跳正在运行，请稍候查看结果。")
    try:
        settings = heartbeat_store.settings()
        if not settings["interests"]:
            raise ValueError("请先添加至少一个关注方向。")
        until = now or _now()
        local_now = local_now or datetime.now()
        since = until - timedelta(days=ARXIV_WINDOW_DAYS)
        seen = set(heartbeat_store.seen())
        projects = project_store.list()
        items, log, new_keys = [], [], []
        for interest in settings["interests"]:
            for provider in settings["providers"]:
                record = _search(interest, provider, since, until, searcher, crossref_searcher)
                entry = (record.get("search_log") or [{}])[0]
                log.append({"interest": interest["label"], "provider": provider, "status": entry.get("status", "failed"),
                            "result_count": int(entry.get("result_count") or 0), "error": entry.get("error")})
                for source in record.get("sources", []) or []:
                    key = paper_key(source)
                    if key in seen or key in new_keys:
                        continue
                    new_keys.append(key)
                    abstract = re.sub(r"\s+", " ", str(source.get("abstract") or "")).strip()
                    items.append({
                        "key": key, "title": source.get("title", ""), "authors": list(source.get("authors") or [])[:4],
                        "year": source.get("year_or_version"), "url": source.get("url"), "provider": provider,
                        "interest": interest["label"], "abstract": abstract[:280] + ("…" if len(abstract) > 280 else ""),
                        "related_projects": relate(source, interest, projects),
                    })
        items.sort(key=lambda i: (not any(r["needs_review"] for r in i["related_projects"]), not i["related_projects"]))
        items = items[:MAX_ITEMS]
        failed = sum(1 for entry in log if entry["status"] == "failed")
        briefing = {
            "id": uuid.uuid4().hex, "created_at": _iso(until), "trigger": trigger,
            "window": {"arxiv_since": _iso(since), "until": _iso(until), "crossref_year": until.year},
            "interests": [i["label"] for i in settings["interests"]], "providers": settings["providers"], "items": items,
            "search_log": log,
            "summary": {"new_count": len(items), "related_count": sum(1 for i in items if i["related_projects"]),
                        "review_count": sum(1 for i in items if any(r["needs_review"] for r in i["related_projects"])),
                        "query_count": len(log), "failed_count": failed},
            "limitations": [
                "每个方向、每个来源只取第一页最多 5 条结果，不是穷尽检索；未命中不代表没有相关研究。",
                "条目来自题录与摘要元数据，尚未阅读全文；与课题的关联基于关键词和标识符匹配，需要研究者判断。",
            ],
        }
        heartbeat_store.add_briefing(briefing)
        heartbeat_store.add_seen([i["key"] for i in items])
        heartbeat_store.mark_run(local_now.date().isoformat(), briefing["created_at"])
        return briefing
    finally:
        lock.release()


def next_run(settings, local_now=None):
    if not settings.get("enabled") or not settings.get("interests"):
        return None
    local_now = local_now or datetime.now()
    hour, minute = map(int, settings["run_at"].split(":"))
    today = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    done_today = settings.get("last_run_date") == local_now.date().isoformat()
    target = today + timedelta(days=1) if done_today else max(today, local_now)
    return target.strftime("%Y-%m-%d %H:%M")


def due(settings, local_now):
    if not settings.get("enabled") or not settings.get("interests"):
        return False
    if settings.get("last_run_date") == local_now.date().isoformat():
        return False
    return local_now.strftime("%H:%M") >= settings["run_at"]


class Scheduler:
    """Daemon thread that checks once a minute whether today's beat is due."""

    def __init__(self, project_store, heartbeat_store, interval=60, clock=datetime.now, searcher=None, crossref_searcher=None):
        self.project_store, self.heartbeat_store = project_store, heartbeat_store
        self.interval, self.clock = interval, clock
        self.searchers = {"searcher": searcher, "crossref_searcher": crossref_searcher}
        self.stop = threading.Event()
        self.thread = None
        self.last_error = None

    def tick(self):
        if not self.heartbeat_store.path.exists():
            self.stop.set()
            return None
        settings = self.heartbeat_store.settings()
        if due(settings, self.clock()):
            try:
                return run_heartbeat(self.project_store, self.heartbeat_store, trigger="scheduled", local_now=self.clock(),
                                     **self.searchers)
            except RuntimeError:
                return None
        return None

    def _loop(self):
        while not self.stop.wait(self.interval):
            try:
                self.tick()
                self.last_error = None
            except Exception as error:  # Keep the daemon alive; surface a generic state only.
                self.last_error = type(error).__name__

    def start(self):
        if self.thread is None:
            self.thread = threading.Thread(target=self._loop, name="research-heartbeat", daemon=True)
            self.thread.start()
        return self
