"""Paper-backed checklists. Only the existing four bounded workers can execute."""
import hashlib
import json
import math
import re
import uuid

import engine
import experiments
import literature_service
import micro_experiments

RSVD = "randomized_svd"
FIELDS = {
    "data": ("数据", r"数据集|训练集|样本来自|实验数据|数据[:：]|合成矩阵|\b(?:data\s?sets?|training data|synthetic (?:matrices|data)|samples? from|MNIST|CIFAR|ImageNet)\b"),
    "preprocessing": ("预处理", r"预处理|归一化|标准化|去均值|中心化|\b(?:pre[- ]?process\w*|normaliz\w*|standardiz\w*|centering|resiz\w*)\b"),
    "parameters": ("实验参数", r"超?参数|学习率|批大小|步长|目标秩|过采样|迭代次数|\b(?:parameters?|learning rate|batch size|oversampling|power iterations?|epochs?|step size)\b|\b[pqkr]\s*=\s*\d"),
    "baseline": ("对照基线", r"基线|对照组|对照方法|作为对照|与.+?比较|\b(?:baseline\w*|compared (?:to|with)|against|standard svd|truncated svd)\b"),
    "metric": ("评价指标", r"指标|准确率|相对误差|残差|损失函数|\b(?:metrics?|accuracy|relative error|residual|rmse|auc|f1.score|frobenius norm)\b"),
    "split": ("数据划分", r"(?:数据|样本|训练集|测试集)(?:集)?(?:的)?划分|测试集占|训练[集和、/]+测试|验证集占|\b(?:(?:data(?:set)?|samples?|train(?:ing)?|test)\s+splits?|split\s+(?:the\s+)?(?:data(?:set)?|samples?)|train/test|training and test|held.out)\b"),
    "environment": ("依赖环境", r"依赖环境|运行环境|软件版本|\b(?:python|cuda|pytorch|tensorflow|matlab|numpy|scipy|jax)\b"),
    "budget": ("计算预算", r"计算预算|算力|耗时|运行时间|重复.{0,8}次|次重复|\b(?:budget|gpu.hours|cpu.hours|runtime|wall.clock|repeats?|repeated|seconds)\b"),
    "result": ("原文结果", r"结果|实测|达到|降低至|误差为|准确率为|\b(?:achiev\w*|obtain\w*|results?|reports?|outperform\w*)\b"),
}
PATTERNS = {k: re.compile(pattern, re.I) for k, (_, pattern) in FIELDS.items()}
# These describe what the local workers really do. They never become paper evidence.
CONDITIONS = {
    RSVD: ("三种固定谱的合成矩阵", "按指定秩构造矩阵，固定随机种子", "精确截断 SVD", "相对 Frobenius 误差"),
    "convex_opt": ("给定条件数的强凸二次函数", "固定种子生成 Hessian 与初始点", "步长 1/L 的梯度下降", "末步与初始目标值之比"),
    "lora_rank": ("含噪声的合成低秩增量", "按指定噪声比例扰动真实增量", "全秩拟合", "相对真实增量的 Frobenius 误差"),
    "nystrom_kernel": ("含离群簇的合成样本", "构造 RBF 核矩阵", "均匀采样与加权采样，核对谱截断下界", "核重构相对误差"),
}


def text(value, limit, label, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()) or "\x00" in value:
        raise ValueError(f"{label}应为{'非空' if required else ''}文本，最多 {limit} 字")
    return value.strip()


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False).encode()).hexdigest()


def find(items, identity, label):
    for item in items:
        if item["id"] == identity:
            return item
    raise ValueError(f"找不到这条{label}，请重新选择")


def selected(project):
    dmap = project["direction_map"]
    if dmap.get("stage") == "topic_selected":
        return next((t for t in dmap.get("topics", []) if t["id"] == dmap.get("selected_topic_id")), None)
    return None


def workspace(project):
    support = experiments.supported(project)
    micro = micro_experiments.list_templates(project)
    templates = [{"id": RSVD, "title": "随机 SVD", "defaults": experiments.defaults(),
                  "summary": "在三种合成矩阵上比较过采样与幂迭代的误差和耗时",
                  "blocked": "" if support["supported"] else support["reason"]}]
    for template in micro["templates"]:
        templates.append(template | {"blocked": "" if selected(project) else "请先在方向探索选定一个候选课题"})
    for spec in templates:
        spec["conditions"] = local_conditions(spec["id"], spec["defaults"])
    return {"fields": {key: label for key, (label, _) in FIELDS.items()}, "templates": templates,
            "recommended": RSVD if support["supported"] else micro["recommended_template"],
            "tasks": project.get("replication_tasks", [])}


def document_scope(project, body):
    doc = find(project.get("paper_documents", []), body.get("document_id"), "论文正文")
    title = literature_service.document_source(project, doc["run_id"], doc["source_id"])["title"]
    target = text(body.get("target"), 200, "目标实验")
    start, end = body.get("first_page", 1), body.get("last_page", len(doc["pages"]))
    if type(start) is not int or type(end) is not int or not 1 <= start <= end <= len(doc["pages"]):
        raise ValueError("请在导入正文的实际页数内选择实验页码范围")
    return doc, {"document_id": doc["id"], "paper": title, "target": target,
                 "first_page": start, "last_page": end, "file_sha256": doc["file_sha256"]}


def extract(project, body):
    """Rank verbatim sentences by field, target words, and proximity to the target."""
    doc, scope = document_scope(project, body)
    terms = set(re.findall(r"[a-z0-9][a-z0-9_-]+|[\u4e00-\u9fff]{2,4}", scope["target"].lower()))
    candidates = {key: [] for key in FIELDS}
    for page in doc["pages"][scope["first_page"] - 1:scope["last_page"]]:
        content = page["text"]
        bibliography = re.search(r"(?im)^\s*(?:references|bibliography|参考文献)\s*$", content)
        if bibliography:
            content = content[:bibliography.start()]
        lower = content.lower()
        page_score = sum(t in lower for t in terms)
        # Cap each match so unpunctuated PDFs remain linear to scan.
        for match in re.finditer(r".{1,520}?(?:[。！？；;]|\.(?=\s|$)|(?=\n\s*\n)|\Z|(?<=\n)(?=\S{1,12}[:：]))|.{1,520}", content, re.S):
            quote = match.group().strip()
            if len(quote) < 4:
                continue
            start = match.start() + len(match.group()) - len(match.group().lstrip())
            vicinity = content[max(0, start - 240):start + len(quote)].lower()
            weight = page_score + 3 * sum(t in vicinity for t in terms) + 5 * sum(t in quote.lower() for t in terms)
            anchor = {"document_id": doc["id"], "file_sha256": doc["file_sha256"], "page": page["number"],
                      "page_sha256": page["text_sha256"], "quote": quote, "start": start, "end": start + len(quote)}
            for key, pattern in PATTERNS.items():
                hit = pattern.search(quote)
                if not hit or (key == "result" and not re.search(r"\d", quote)):
                    continue
                score = weight + (5 if hit.start() <= 4 else 0) + (2 if re.search(r"\d", quote) else 0)
                if len(quote) > 360:
                    score -= 3
                pool = candidates[key]
                if len(pool) < 4 or score > pool[-1][0]:
                    pool.append((score, anchor))
                    pool.sort(key=lambda pair: -pair[0])
                    del pool[4:]
        if bibliography:
            break
    return scope | {"candidates": {key: [anchor for _, anchor in pool] for key, pool in candidates.items()}}


def validate_config(template, raw):
    if not isinstance(template, str) or template not in CONDITIONS or not isinstance(raw, dict):
        raise ValueError("执行范围仅限四种本地模板")
    if template == RSVD:
        return experiments.validate_config(raw)
    if raw.get("template", template) != template:
        raise ValueError("参数和所选模板不一致")
    return micro_experiments.validate_config(raw | {"template": template})


def local_conditions(template, cfg):
    data, prep, base, metric = CONDITIONS[template]
    if template == RSVD:
        count = 3 * len(cfg["p_values"]) * len(cfg["q_values"])
    elif template == "convex_opt":
        count = 3 * len(cfg["condition_numbers"])
    elif template == "lora_rank":
        count = len(cfg["lora_ranks"]) + 1
    else:
        count = 2 * len(cfg["landmarks"])
    runs = count * cfg["repeats"]
    extra = f'，另有 {3 * cfg["repeats"]} 次精确基线' if template == RSVD else ""
    return {"data": data, "preprocessing": prep, "baseline": base, "metric": metric,
            "parameters": " · ".join(f"{k}={v}" for k, v in cfg.items() if k != "template"),
            "environment": "本机 Python / NumPy 隔离进程，固定模板",
            "split": "合成数据直接评估，无独立训练集与测试集划分",
            "budget": f'{count} 组 × {cfg["repeats"]} 次重复 = {runs} 次{extra}'}


def checked_fields(project, doc, scope, raw, local):
    if not isinstance(raw, dict) or set(raw) - set(FIELDS):
        raise ValueError("复现清单字段无效")
    fields, missing = {}, []
    for key in FIELDS:
        item = raw.get(key, {})
        if not isinstance(item, dict):
            raise ValueError("复现条件格式无效")
        anchor = item.get("anchor")
        if anchor is not None:
            anchor = literature_service.validate_document_anchor(project, doc["run_id"], doc["source_id"], anchor)
            if anchor["document_id"] != doc["id"] or not scope["first_page"] <= anchor["page"] <= scope["last_page"]:
                raise ValueError("原句超出本次论文或目标页码范围")
        supplement = text(item.get("supplement", ""), 600, "补充说明", False)
        use_local = item.get("use_template") is True and key in local
        unresolved = re.fullmatch(r"(?:未说明|待补(?:充)?|未知|待确认|待查|缺失|不详|TBD|unknown|[?？—-]+)", supplement, re.I)
        if not (anchor or (supplement and not unresolved) or use_local) and key != "result":
            missing.append(key)
        fields[key] = {"anchor": anchor, "supplement": supplement, "use_template": use_local}
    return fields, missing


def save(project, body):
    doc, scope = document_scope(project, body)
    template = body.get("template")
    cfg = validate_config(template, body.get("config"))
    local = local_conditions(template, cfg)
    fields, missing = checked_fields(project, doc, scope, body.get("fields"), local)
    tasks = project.setdefault("replication_tasks", [])
    stamp = engine.now()
    if body.get("id"):
        task = find(tasks, body["id"], "复现任务")
        if task["status"] != "draft" or task["revision"] != body.get("revision"):
            raise ValueError("任务已执行或已被修改，请重新打开清单")
        if any(task[key] != scope[key] for key in ("document_id", "target", "first_page", "last_page")):
            raise ValueError("目标已变化，请为新目标单独建立清单")
    else:
        task = {"id": uuid.uuid4().hex, "created_at": stamp, "status": "draft"}
        tasks.append(task)
    task.update(scope, template=template, config=cfg, fields=fields, local=local, missing=missing,
                topic_sha256=fingerprint(selected(project)), revision=uuid.uuid4().hex, updated_at=stamp)
    engine.add_event(project, "replication_saved", f'保存复现清单「{scope["target"]}」，待补 {len(missing)} 项')
    return task


def execute(project, task_id, body):
    task = find(project.get("replication_tasks", []), task_id, "复现任务")
    if set(body) != {"confirmed", "revision"} or body.get("confirmed") is not True:
        raise ValueError("请先核对原文、实验设置、评价指标与预算，再明确确认运行")
    if task["status"] != "draft" or body["revision"] != task["revision"]:
        raise ValueError("清单已变更或运行过，请刷新后重新确认")
    if task["topic_sha256"] != fingerprint(selected(project)):
        raise ValueError("选题已变化，请重新保存并核对清单")
    validate_task(project, task)
    if task["missing"]:
        raise ValueError("尚有待补条件，请逐项确认或明确采用本地模板条件")
    runner = experiments if task["template"] == RSVD else micro_experiments
    stamp = engine.now()
    run = runner.run(project, task["config"])
    run["replication_task_id"] = task_id
    return run, stamp


def attach(project, task_id, revision, run, stamp):
    task = find(project["replication_tasks"], task_id, "复现任务")
    if task["status"] != "draft" or task["revision"] != revision:
        raise ValueError("运行中的复现清单已变更")
    module = experiments if task["template"] == RSVD else micro_experiments
    module.attach_result(project, run)
    task.update(run_id=run["id"], status=run["status"], confirmed_at=stamp, updated_at=engine.now())


def measurements(run):
    rows = []
    for group in run.get("groups", []):
        if "relative_error" in group:
            setting = f'{group["dataset_id"]} · p={group["p"]} · q={group["q"]}'
            metric, timing, label = group["relative_error"], group["timing_ms"], "相对 Frobenius 误差"
        else:
            setting = f'{group["dataset_name"]} · {group["setting"]}'
            metric, timing, label = group["primary"], group["time_ms"], group["primary_label"]
        rows.append({"setting": setting, "metric": label, "value": metric["median"], "time_ms": timing["median"]})
    return rows


def comparison(task, run, body):
    if run["status"] != "success":
        raise ValueError("本次实验没有成功的实测结果")
    rows = measurements(run)
    idx = body.get("group")
    if type(idx) is not int or not 0 <= idx < len(rows):
        raise ValueError("请选择本次实测的一组配置")
    note = text(body.get("note"), 600, "差异说明")
    result = {"group": idx, "measured": rows[idx], "note": note, "comparable": body.get("comparable") is True}
    if result["comparable"]:
        anchor = task["fields"]["result"]["anchor"]
        original = text(body.get("original"), 40, "原文数值")
        number = re.compile(r"(?<![\w.+-])[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?%?(?![\d%]|\.\d)", re.ASCII)
        if not anchor or original not in number.findall(anchor["quote"]):
            raise ValueError("数值应逐字来自已定位的原文结果，条件不同请保留定性对照")
        value = float(original.rstrip("%")) / (100 if original.endswith("%") else 1)
        delta = rows[idx]["value"] - value
        if not math.isfinite(delta):
            raise ValueError("数值超出可比较范围")
        result.update(original=original, difference=delta)
    return result


def record_comparison(project, task_id, body):
    task = find(project.get("replication_tasks", []), task_id, "复现任务")
    run = find(project.get("experiments", []), task.get("run_id"), "实验")
    item = comparison(task, run, body)
    task.setdefault("comparisons", []).append(item | {"id": uuid.uuid4().hex, "created_at": engine.now()})
    engine.add_event(project, "replication_compared", f'复现对照「{task["target"]}」 · {item["note"]}')


def validate_task(project, task):
    doc, scope = document_scope(project, task)
    cfg = validate_config(task["template"], task["config"])
    local = local_conditions(task["template"], cfg)
    fields, missing = checked_fields(project, doc, scope, task["fields"], local)
    if (any(task[key] != value for key, value in scope.items()) or fields != task["fields"]
            or cfg != task["config"] or local != task["local"] or missing != task["missing"]
            or task["status"] not in ("draft", "success", "failed")):
        raise ValueError("复现任务与论文、条件或参数不一致")
    if task["status"] == "draft":
        if task.get("run_id") or task.get("comparisons"):
            raise ValueError("清单草稿不能包含执行结果")
        return
    run = find(project.get("experiments", []), task["run_id"], "实验")
    if (missing or run["status"] != task["status"] or run["config"] != cfg
            or run.get("replication_task_id") != task["id"] or run["experiment_type"] != task["template"]):
        raise ValueError("复现记录没有匹配的执行依据")
    for item in task.get("comparisons", []):
        computed = comparison(task, run, item)
        if computed != {k: v for k, v in item.items() if k not in ("id", "created_at")}:
            raise ValueError("复现差异与实测结果不一致")
