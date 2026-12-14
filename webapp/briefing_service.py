"""Generate project-local meeting briefs from dated, reviewable source records."""
from datetime import date, datetime, timedelta, timezone
import re
import uuid

import engine
from replication_service import FIELDS, find, fingerprint, measurements, selected, text

LOCAL = timezone(timedelta(hours=8))
EVENTS = {
    "topic_selected": ("选定课题", False), "reopened": ("重新比较方向", False),
    "skill_workflow_proposal_accepted": ("接受方案修订", False),
    "skill_workflow_proposal_rejected": ("放弃方案修订", True),
    "theory_proposal_accepted": ("接受命题修订", False),
    "theory_proposal_rejected": ("放弃命题修订", True),
    "skill_workflow_failed": ("方案生成未完成", True),
    "theory_proposal_failed": ("命题修订未完成", True),
}
TITLES = {"randomized_svd": "随机 SVD", "lora_rank": "LoRA 秩对照",
          "convex_opt": "凸优化", "nystrom_kernel": "Nyström 核近似"}


def week(value=None):
    try:
        day = date.fromisoformat(value) if value else datetime.now(LOCAL).date()
        monday = day - timedelta(days=day.weekday())
        return monday.isoformat(), (monday + timedelta(days=6)).isoformat()
    except (ValueError, TypeError, OverflowError):
        raise ValueError("请选择有效的周报日期") from None


def day_of(stamp):
    moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if moment.tzinfo is None:
        raise ValueError("记录时间缺少时区")
    return moment.astimezone(LOCAL).date().isoformat()


def config_text(run):
    return " · ".join(f"{k}={v}" for k, v in run.get("config", {}).items() if k != "template")


def run_summary(run):
    if run["status"] != "success":
        return (run.get("error") or {}).get("message") or "未取得有效结果，请检查运行日志"
    metrics = run.get("metrics", {})
    parts = [f'{metrics.get("configuration_count", 0)} 组配置',
             f'{metrics.get("total_run_count", metrics.get("randomized_run_count", 0))} 次运行']
    groups = measurements(run)
    if groups:
        values = [r["value"] for r in groups]
        times = [r["time_ms"] for r in groups]
        parts += [f'{groups[0]["metric"]}各组中位数 {min(values):.4g}–{max(values):.4g}',
                  f'耗时中位数 {min(times):.4g}–{max(times):.4g} ms']
    return "，".join(parts)


def revision_preview(project, run_id):
    """Offer an editable next step, bound to one exact run and its current topic."""
    run = find(project.get("experiments", []), run_id, "实验")
    topic = selected(project)
    if not topic or topic != run.get("selected_topic_snapshot"):
        raise ValueError("当前选题与实验快照不同，请选回原课题或在新方向下重跑")
    previous = next((r for r in reversed(project.get("experiment_revisions", []))
                     if r["topic_id"] == topic["id"]), None)
    suggestion = {
        "randomized_svd": "固定矩阵谱与目标秩，按相同矩阵访问次数比较过采样与幂迭代",
        "lora_rank": "固定噪声与真实秩，对照训练残差和真实增量误差，检查增秩是否过拟合",
        "convex_opt": "按相同条件数与迭代预算比较三种方法，同时检查目标残差和梯度范数",
        "nystrom_kernel": "固定地标数与核参数，比较两种采样策略的误差及相对谱截断下界",
    }.get(run.get("experiment_type"), "固定基线与评价指标，复核本轮测量")
    if run["status"] != "success":
        suggestion = "先核对失败日志、输入范围和运行环境，沿用已保存参数重试，取得有效结果后再比较"
    elif run.get("config", {}).get("repeats", 1) < 3:
        suggestion += "。本轮重复不足三次，先增加重复次数再判断稳定性"
    details = {"run_id": run["id"], "topic_id": topic["id"], "topic_title": topic["title"],
               "summary": run_summary(run), "config": config_text(run),
               "previous": previous["text"] if previous else "", "suggestion": suggestion}
    return details | {"revision": fingerprint([details, topic, previous and previous["id"]])}


def accept_revision(project, run_id, body):
    proposal = revision_preview(project, run_id)
    if body.get("confirmed") is not True or proposal["revision"] != body.get("revision"):
        raise ValueError("请先预览并确认当前实验的方案修订")
    note = text(body.get("text"), 800, "修订内容")
    item = {"id": uuid.uuid4().hex, "confirmed_at": engine.now(), "text": note,
            "topic_id": proposal["topic_id"], "topic_title": proposal["topic_title"], "run_id": run_id}
    project.setdefault("experiment_revisions", []).append(item)
    engine.add_event(project, "experiment_revision_confirmed", "确认实验方案修订 · " + note)


def decision_details(project):
    """Common text for Markdown and TeX. Escaping is done by the respective exporter."""
    facts = []
    for run in project.get("experiments", []):
        label = TITLES.get(run.get("experiment_type"), "数值实验")
        origin = "备份快照" if run.get("backup_restore") else "固定模板"
        facts.append(f'{label} · {origin} · {run["id"]} · {config_text(run)} · {run_summary(run)}')
    for task in project.get("replication_tasks", []):
        state = {"draft": "未运行", "success": "已执行本地对照", "failed": "执行失败"}[task["status"]]
        facts.append(f'复现任务 · {task["paper"]} · {task["target"]} · {state} · {task.get("run_id", task["id"])}')
        for key, field in task["fields"].items():
            anchor = field["anchor"]
            pieces = []
            if anchor:
                pieces.append(f'第 {anchor["page"]} 页，字符 [{anchor["start"]}, {anchor["end"]}) · {anchor["quote"]}')
            if field["supplement"]:
                pieces.append("研究者补充 · " + field["supplement"])
            if field["use_template"]:
                pieces.append("本地条件 · " + task["local"][key])
            if pieces:
                facts.append(FIELDS[key][0] + " · " + " · ".join(pieces))
        for item in task.get("comparisons", []):
            m = item["measured"]
            delta = f'原文 {item["original"]} · 差值 {item["difference"]:+.6g}' if item.get("comparable") else "定性对照"
            facts.append(f'{m["setting"]} · {m["metric"]} · 实测 {m["value"]:.6g} · {delta} · {item["note"]}')
    for item in project.get("experiment_observations", []):
        facts.append(f'失效条件 · {item["condition"]} · {item["reason"]} · {item["run_id"]}')
    for entry in project.get("experiment_revisions", []):
        facts.append(f'已确认的实验方案修订 · {entry["topic_title"]} · {entry["run_id"]} · {entry["text"]}')
    for entry in project.get("lean_sketch_runs", []):
        facts.append(f'Lean 4 · {entry["statement"]} · {entry["status"]} · {entry["id"]}')
    for entry in project.get("lean_runs", []):
        value = entry["verification"]
        facts.append(f'Lean 4 · {value["case_id"]} · {value["status"]} · {entry["id"]}')
    return facts


def records(project, start, end):
    items = []

    def add(kind, item, stamp, label, summary, *, failed=False, detail="", **links):
        if not stamp or not start <= day_of(stamp) <= end:
            return
        items.append({"key": f'{kind}/{item["id"]}', "created_at": stamp, "day": day_of(stamp),
                      "label": label, "summary": summary, "failed": failed, "detail": detail, **links})

    titles = {(s["id"], ref["id"]): ref["title"] for s in project.get("literature_searches", [])
              for ref in s.get("sources", [])}
    for note in project.get("reading_notes", []):
        if not note.get("confirmed"):
            continue
        example = note.get("origin") == "curated_example"
        title = titles.get((note["run_id"], note["source_id"]), note["source_id"])
        add("reading", note, note.get("checked_at"), "案例摘录" if example else "阅读笔记",
            note["content"], detail=f'{title} · {note.get("locator", "")}',
            anchor=note.get("document_anchor"), example=example)
    runs = {row["id"]: row for row in project.get("experiments", [])}
    tasks = {t["id"]: t for t in project.get("replication_tasks", [])}
    for run in runs.values():
        task = tasks.get(run.get("replication_task_id"))
        title = TITLES.get(run.get("experiment_type"), "数值实验")
        context = f'{task["target"]} · {task["paper"]} · ' if task else ""
        add("experiment", run, run.get("finished_at") or run.get("created_at"),
            ("复现对照 · " if task else "") + title, run_summary(run), failed=run["status"] != "success",
            detail=context + config_text(run), run_id=run["id"], task_id=run.get("replication_task_id"))
    for note in project.get("experiment_observations", []):
        run = runs[note["run_id"]]
        add("observation", note, note["created_at"], "失效条件", note["reason"], failed=True,
            detail=note["condition"] + " · " + config_text(run), run_id=run["id"])
    for entry in project.get("experiment_revisions", []):
        add("revision", entry, entry["confirmed_at"], "实验方案修订", entry["text"],
            detail=entry["topic_title"] + " · " + run_summary(runs[entry["run_id"]]), run_id=entry["run_id"])
    for task in tasks.values():
        for item in task.get("comparisons", []):
            row = item["measured"]
            diff = f' · 差值 {item["difference"]:+.5g}' if item.get("comparable") else " · 定性对照"
            add("comparison", item, item["created_at"], "复现差异", item["note"],
                detail=f'{task["target"]} · {row["setting"]} · {row["metric"]} {row["value"]:.5g}' + diff,
                task_id=task["id"], run_id=task["run_id"], anchor=task["fields"]["result"]["anchor"])
    for hist in project.get("history", []):
        if hist["action"] in EVENTS:
            label, failed = EVENTS[hist["action"]]
            add("event", hist, hist["created_at"], label, hist["summary"], failed=failed,
                detail=hist.get("revision_note", ""))
    for run in project.get("lean_sketch_runs", []):
        add("sketch", run, run["created_at"], "Lean 4 参数核验", f'{run["statement"]} · {run["status"]}',
            detail=run["template_title"], failed=run["status"] != "passed")
    for run in project.get("lean_runs", []):
        v = run["verification"]
        status = v.get("status")
        add("lean", run, v.get("finished_at") or v.get("created_at"), "Lean 4 核验",
            f'{v.get("case_id")} · {status}', detail=str(v.get("formal_statement") or (v.get("error") or {}).get("code") or ""),
            failed=status != "passed" or (v.get("trust") or {}).get("passed") is False)
    return sorted(items, key=lambda item: datetime.fromisoformat(item["created_at"].replace("Z", "+00:00")), reverse=True)


def observe(project, run_id, body):
    find(project.get("experiments", []), run_id, "实验")
    note = {"id": uuid.uuid4().hex, "created_at": engine.now(), "run_id": run_id,
            "condition": text(body.get("condition"), 300, "失效条件"), "reason": text(body.get("reason"), 600, "失败现象或原因")}
    project.setdefault("experiment_observations", []).append(note)
    engine.add_event(project, "experiment_observation_saved", f'记录实验失效条件 · {note["condition"]}')


def draft(project, when=None):
    start, end = week(when)
    items = records(project, start, end)
    context = {"start": start, "end": end, "items": items, "project_title": project["title"]}
    questions, plans = [], []
    focus = next((r for r in items if r["failed"]), None)
    if focus:
        questions.append({"source": focus["key"], "text": f'「{focus["label"]}」的失败是否影响当前方向，需要调整哪项假设？'})
        plans.append({"source": focus["key"], "text": "核对失效条件，安排一次最小对照",
                      "needs": "明确需要固定的变量与通过标准"})
    task = next((t for t in reversed(project.get("replication_tasks", []))
                 if t["status"] == "draft" and t["missing"] and day_of(t["updated_at"]) <= end), None)
    if task:
        plans.append({"source": "project", "text": f'核对复现任务「{task["target"]}」',
                      "needs": "补齐" + "、".join(FIELDS[k][0] for k in task["missing"])})
    latest = next((r for r in items if r["key"].startswith("experiment/") and not r["failed"]), None)
    if latest and not questions:
        questions.append({"source": latest["key"], "text": "本次对照能支持哪条判断，还缺少哪组基线？"})
    if latest and not plans:
        plans.append({"source": latest["key"], "text": "复核误差和耗时分布，决定是否修订实验方案", "needs": "确认评价指标与计算预算"})
    reading = next((r for r in items if r["key"].startswith("reading/") and not r.get("example")), None)
    if reading and not plans:
        plans.append({"source": reading["key"], "text": "回查原文并整理一组可检验的对照条件", "needs": "核对数据、基线和评价指标"})
    context.update(questions=questions, plans=plans)
    return context | {"revision": fingerprint(context)}


def edits(raw, sources, plan=False):
    if not isinstance(raw, list) or len(raw) > 30:
        raise ValueError("每栏最多 30 条")
    result = []
    for row in raw:
        if not isinstance(row, dict) or not isinstance(row.get("source"), str) or row["source"] not in sources:
            raise ValueError("请为讨论问题和计划选择已勾选的记录或项目本身作为依据")
        item = {"text": text(row.get("text"), 300, "下周任务" if plan else "讨论问题"), "source": row["source"]}
        if plan:
            item["needs"] = text(row.get("needs"), 300, "待补条件")
        result.append(item)
    return result


def confirm(project, body):
    if body.get("confirmed") is not True:
        raise ValueError("请核对周报内容后再确认归档")
    current = draft(project, body.get("start"))
    if current["revision"] != body.get("revision"):
        raise ValueError("本周记录已变化，请刷新并重新核对周报")
    keys = body.get("selected")
    allowed = {r["key"] for r in current["items"]}
    if (not isinstance(keys, list) or not all(isinstance(k, str) and k in allowed for k in keys)
            or len(set(keys)) != len(keys)):
        raise ValueError("请选择本项目本周的有效记录")
    sources = set(keys) | {"project"}
    row = {key: current[key] for key in ("start", "end", "project_title", "revision")}
    row.update(id=uuid.uuid4().hex, confirmed_at=engine.now(),
               items=[r for r in current["items"] if r["key"] in sources],
               questions=edits(body.get("questions", []), sources),
               plans=edits(body.get("plans", []), sources, True))
    if not (keys or row["questions"] or row["plans"]):
        raise ValueError("请至少选择一条记录，或填写问题与下周计划")
    if project.get("backup_restore"):
        row["restored_sources"] = True
    project.setdefault("weekly_reports", []).append(row)
    engine.add_event(project, "weekly_report_confirmed", f'确认组会周报 · {row["start"]} 至 {row["end"]} · {len(keys)} 条记录')


def validate_report(project, row):
    if week(row["start"]) != (row["start"], row["end"]):
        raise ValueError("周报日期范围无效")
    text(row["project_title"], 2000, "周报项目名")
    sources = {"project"}
    original = {r["key"]: r for r in records(project, row["start"], row["end"])}
    for r in row["items"]:
        if (r["key"] in sources or original.get(r["key"]) != r or type(r["failed"]) is not bool):
            raise ValueError("周报记录与本周的项目依据不一致")
        for field in ("key", "label", "summary", "detail"):
            text(r[field], 16000, "周报内容", False)
        if r.get("run_id"):
            find(project.get("experiments", []), r["run_id"], "实验")
        if r.get("task_id"):
            find(project.get("replication_tasks", []), r["task_id"], "复现任务")
        if r.get("anchor"):
            import literature_service
            doc = find(project.get("paper_documents", []), r["anchor"]["document_id"], "原文")
            literature_service.validate_document_anchor(project, doc["run_id"], doc["source_id"], r["anchor"])
        sources.add(r["key"])
    edits(row["questions"], sources)
    edits(row["plans"], sources, True)


def markdown(row):
    def safe(value):
        # Export literal notes, including Markdown and HTML copied from papers.
        return re.sub(r"([\\\x60*_{}\[\]()#!|])", r"\\\1", " ".join(str(value).split())).replace("<", "&lt;").replace(">", "&gt;")

    lines = [f'# {safe(row["project_title"])} · 组会周报', "", f'{row["start"]} — {row["end"]}（北京时间）',
             f'研究者确认于 {row["confirmed_at"]}', ""]
    if row.get("backup_restore") or row.get("restored_sources"):
        lines.extend(["含备份快照，未重新核验", ""])
    refs = {"project": "项目本身"}
    refs.update({r["key"]: f"R{i}" for i, r in enumerate(row["items"], 1)})
    for label, failed in (("本周进展与阅读材料", False), ("失败尝试与放弃的方案", True)):
        lines.extend(["## " + label, ""])
        entries = [r for r in row["items"] if r["failed"] == failed]
        for r in entries:
            lines.append(f'- {refs[r["key"]]} · {r["day"]} · **{safe(r["label"])}**  {safe(r["summary"])}')
            if r["detail"]:
                lines.append("  - " + safe(r["detail"]))
            if r.get("anchor"):
                a = r["anchor"]
                lines.append(f'  - 第 {a["page"]} 页，字符 [{a["start"]}, {a["end"]}) · {safe(a["quote"])}')
            lines.append("  - 记录 " + safe(r["key"]) + (" · 实验 " + safe(r["run_id"]) if r.get("run_id") else ""))
        if not entries:
            lines.append("本周未选入相关记录")
        lines.append("")
    for key, label in (("questions", "待讨论问题"), ("plans", "下周计划")):
        lines.extend(["## " + label, ""])
        for r in row[key]:
            lines.append(f'- {safe(r["text"])}（依据 {refs[r["source"]]}）')
            if "needs" in r:
                lines.append("  - 待补条件  " + safe(r["needs"]))
        if not row[key]:
            lines.append("未填写")
        lines.append("")
    return "\n".join(lines)
