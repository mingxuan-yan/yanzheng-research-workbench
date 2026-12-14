"use strict";

window.YanzhengResearchTools = (() => {
  const labels = {
    rows: "行数", cols: "列数", rank: "目标秩", p_values: "过采样 p", q_values: "幂迭代 q",
    repeats: "重复次数", data_seed: "随机种子", dim: "维度", steps: "步数", condition_numbers: "条件数",
    d_model: "模型维度", true_rank: "真实秩", lora_ranks: "LoRA 秩", noise_std_pct: "噪声比例 %", n_samples: "样本数",
    landmarks: "地标数", rbf_gamma_tenths: "核参数 γ × 10"
  };
  const statuses = {draft: "待确认", success: "已运行", failed: "执行失败"};
  const id = encodeURIComponent;
  const fmt = value => Number.isFinite(value) ? String(Number(value.toPrecision(6))) : "—";
  function compact(s, n = 72) {
    const chars = Array.from(String(s || "").trim());
    if (chars.length <= n) return chars.join("");
    const part = chars.slice(0, n - 1).join("");
    const stop = Math.max(...["，", "。", " · ", "；", " "].map(sep => part.lastIndexOf(sep)));
    const cut = stop >= n * 0.55 ? part.slice(0, stop) : part.replace(/[-+.\d%–eE]+$/, "");
    return (cut || "详见记录") + "…";
  }
  const by = (items, key) => (items || []).find(row => row.id === key);

  function create({api, date, escape: h, toast, setView, openProject, state, refreshProjects, renderProject, syncMutationControls, chooseValidationMode}) {
    const one = (selector, scope = document) => scope.querySelector(selector);
    const all = (selector, scope) => Array.from(scope.querySelectorAll(selector));
    const project = () => state.project;
    const base = pid => "/api/projects/" + id(pid);
    const opt = (key, value, active) => `<option value="${h(key)}" ${active ? "selected" : ""}>${h(value)}</option>`;
    const btn = (action, label, style = "secondary", attrs = "") =>
      `<button type="button" data-rt="${action}" class="button button-${style} button-small" ${attrs}>${h(label)}</button>`;
    const link = (view, label) => `<button type="button" data-view="${view}" class="text-button">${h(label)} ↗</button>`;
    const head = (index, label, right = "") =>
      `<div class="rt-line"><h2><span class="rt-index">${index}</span>${h(label)}</h2>${right}</div>`;
    const locate = a => a ? `<button class="text-button rt-locate" type="button" data-action="document-anchor-open"
      data-project-id="${h(project().id)}" data-anchor="${h(JSON.stringify(a))}">第 ${a.page} 页 · 字符 [${a.start}, ${a.end}) ↗</button>` : "";
    const runLink = (runId, format = "json") =>
      `<a class="text-button" href="${base(project().id)}/experiments/${id(runId)}/export?format=${format}">${format === "csv" ? "下载 CSV" : "实验记录 JSON"} ↗</a>`;
    const rep = one("#replication-content"), week = one("#weekly-content");
    let workspace, paper, task, choices, report, edited, viewed, revisionRun, busy = false;
    const generations = {replication: 0, weekly: 0};

    function toolbar() {
      const p = project();
      return `<div class="rt-toolbar"><label>研究项目<select data-rt="project">
        ${p ? "" : opt("", "请选择研究项目", true)}
        ${state.projects.map(row => opt(row.id, row.title, row.id === p?.id)).join("")}</select></label>
        <div class="rt-actions">${p ? btn("refresh", "重新读取") : ""}${link("projects", "全部项目")}</div></div>
        ${p?.backup_restore ? '<p class="rt-attention">此项目包含外部备份记录，恢复的快照未重新核验</p>' : ""}`;
    }

    function blank() {
      return `<section class="panel rt-empty"><span class="section-kicker">GET STARTED</span>
        <h2>${state.projects.length ? "选择上方的研究项目" : "从一项研究开始"}</h2>
        <p>可以先打开已有课题，或载入含论文正文与已选方向的公开案例</p>
        <div class="rt-actions">${btn("example", "载入随机 SVD 论文案例", "primary")}${link("explore", "方向探索")}</div></section>`;
    }

    async function show(view, force = false, day) {
      const node = view === "replication" ? rep : week;
      const p = project(), pid = p?.id;
      if (!force && pid && node.dataset.version === pid + p.updated_at && node.querySelector(".rt-toolbar")) return;
      const seq = ++generations[view];
      delete node.dataset.version;
      node.innerHTML = toolbar() + (p ? '<p role="status">正在读取研究记录…</p>' : blank());
      if (!p) return;
      try {
        const path = view === "replication" ? "/replications" : "/weekly-reports/preview" + (day ? "?day=" + id(day) : "");
        const model = await api(base(pid) + path);
        if (seq !== generations[view] || project()?.id !== pid) return;
        if (view === "replication") {
          workspace = model;
          startPaper();
        } else {
          report = model;
          editReport();
        }
        node.dataset.version = pid + p.updated_at;
      } catch (error) {
        if (seq === generations[view]) node.innerHTML = toolbar() + `<p role="alert">${h(error.message)}</p>`;
      }
    }

    async function write(path, body, absolute = false) {
      if (busy || state.mutating || state.experimentBusy || state.literatureBusy) throw new Error("请等待上一步操作完成");
      const pid = project()?.id, token = state.opening;
      busy = state.mutating = true;
      syncMutationControls();
      try {
        const result = await api(absolute ? path : base(pid) + path, {method: "POST", body: JSON.stringify(body)});
        if (token !== state.opening || pid !== project()?.id) throw new Error("已切换研究，请重新打开原项目查看结果");
        if (!absolute) {
          state.project = result.project || result;
          if (path.endsWith("/run")) delete state.experimentWorkspaces[pid];
          state.benchmark = null;
          state.pitfallLedger = null;
          renderProject();
        }
        try { await refreshProjects(false); } catch { toast("记录已保存，项目列表稍后刷新", true); }
        return result;
      } finally {
        busy = state.mutating = false;
        syncMutationControls();
      }
    }

    function taskMenu() {
      const tasks = [...(project().replication_tasks || [])].reverse();
      return `<div class="rt-toolbar rt-subbar"><label>复现任务<select data-rt="task">
        ${opt("", "新建复现任务", !task?.id)}${tasks.map(t => opt(t.id, `${statuses[t.status]} · ${t.target} · ${date(t.updated_at, true)}`, t.id === task?.id)).join("")}
        </select></label>${task ? btn("new", "新建任务") : link("literature", "导入论文")}</div>`;
    }

    function startPaper() {
      paper = task = choices = null;
      const docs = project().paper_documents || [];
      const first = docs[0];
      rep.innerHTML = toolbar() + taskMenu() + `<section class="panel rt-panel">
        ${head("01", "定位目标实验")}${!first ? `<p>这个项目还没有论文正文。先在文献工作台选定题录，导入有文字层的 PDF、TXT 或 Markdown</p>
          <div class="rt-actions">${link("literature", "前往文献工作台")}${btn("example", "用公开论文建立独立案例")}</div>` : `
        <div class="rt-grid">
          <label>导入的论文<select data-rt="paper">${docs.map(doc => opt(doc.id, doc.filename + " · " + doc.pages.length + " 页")).join("")}</select></label>
          <label>目标实验<input data-target maxlength="200" placeholder="例如 表 2 中过采样量对近似误差的影响"></label>
          <div class="rt-inline">
            <label>起始页<input type="number" data-first min="1" value="1" max="${first.pages.length}"></label>
            <label>结束页<input type="number" data-last min="1" value="${first.pages.length}" max="${first.pages.length}"></label>
          </div>
          <div class="rt-actions">${btn("extract", "提取候选原句", "primary")}</div>
        </div><p>优先选择方法与结果所在页。系统在本机按目标与关键词查找原句，由你判断是否属于这项实验</p>`}</section>
        ${first ? `<div class="rt-flow"><span>01　选择论文和实验</span><span>02　核对原文与缺项</span><span>03　确认预算并执行</span><span>04　记录实测差异</span></div>` : ""}`;
      rep.dataset.version = project().id + project().updated_at;
    }

    async function extract(scope, previous) {
      const pid = project().id, seq = ++generations.replication;
      const model = await api(base(pid) + "/replications/extract", {method: "POST", body: JSON.stringify(scope)});
      if (pid !== project()?.id || seq !== generations.replication) return;
      const {candidates, ...details} = model;
      paper = by(project().paper_documents, details.document_id);
      choices = candidates;
      task = previous ? structuredClone(previous) : {
        ...details, fields: {}, status: "draft", template: workspace.recommended,
        config: structuredClone(by(workspace.templates, workspace.recommended).defaults)
      };
      for (const key of Object.keys(workspace.fields)) {
        task.fields[key] ||= {anchor: null, supplement: "", use_template: false};
        const a = task.fields[key].anchor;
        if (a && !choices[key].some(b => a.start === b.start && a.page === b.page && a.quote === b.quote)) choices[key].unshift(a);
      }
      paintTask();
    }


    function conditionRow(key) {
      const row = task.fields[key], selected = row.anchor, options = choices?.[key] || [];
      const isDraft = task.status === "draft", title = workspace.fields[key];
      const status = selected ? "已选原句" : row.supplement ? "人工补充" : row.use_template ? "采用模板" : key === "result" ? "可选" : "待补";
      return `<div class="rt-field" data-field="${key}">
        <div><strong>${h(title)}</strong><small class="${status === '待补' ? 'rt-attention' : ''}" data-status>${status}</small></div>
        <div>${selected ? `<blockquote>${h(selected.quote)}</blockquote>${locate(selected)}` : ""}
        ${isDraft ? `<details class="rt-picker"><summary>${selected ? "更换原句" : options.length ? "查看 " + options.length + " 条候选原句" : "未找到匹配，手动定位"}</summary>
          ${options.map((a, index) => `<div class="rt-candidate"><blockquote>${h(a.quote)}</blockquote>
            <div class="rt-actions">${locate(a)}${btn("choose", "采纳原句", "quiet", `data-index="${index}"`)}</div></div>`).join("")}
          <label>粘贴本次所选页内的原句<textarea data-quote rows="2" maxlength="4000" placeholder="按原文精确匹配，保留换行"></textarea></label>
          <div class="rt-inline"><label>指定页码<input type="number" data-page min="${task.first_page}" max="${task.last_page}" placeholder="可选"></label>${btn("manual", "查找并采纳")}</div>
        </details>${selected ? btn("clear", "移除原句", "quiet") : ""}
        <input aria-label="${title}补充说明" data-supplement maxlength="600" value="${h(row.supplement)}" placeholder="${key === 'result' ? '可补充原文结果说明，留空不做数值比较' : '补充实际设置、限制或不适用原因'}">` :
        row.supplement ? `<p>研究者补充 · ${h(row.supplement)}</p>` : !selected && !row.use_template ? "<p>未提供</p>" : ""}
        </div>
        <div>${key === "result" ? "<p>仅在原文数值、指标和条件可比时计算差值</p>" : `
        <p data-local>${h(localSetting(key))}</p>${isDraft ? `<label class="rt-check"><input type="checkbox" data-local-check ${row.use_template ? "checked" : ""}>采用本地条件</label>` : row.use_template ? "<small>已采用本地条件</small>" : ""}`}</div>
      </div>`;
    }

    function localSetting(key) {
      if (task.local) return task.local[key];
      if (key === "parameters" || key === "budget") return "按下方参数计算，保存后核对";
      return by(workspace.templates, task.template).conditions[key];
    }

    function configPanel() {
      const spec = by(workspace.templates, task.template);
      const blocked = state.status?.cloud_demo ? "在线试用不执行本机实验，请在本地工作台运行" : spec.blocked;
      const draft = task.status === "draft";
      return `<section class="panel rt-panel" id="rt-config">
        ${head("03", "核对本地实验设置", link("explore", "选择方向"))}
        <label>执行模板<select data-rt="template" ${draft ? "" : "disabled"}>
          ${workspace.templates.map(t => opt(t.id, t.title, t.id === task.template)).join("")}</select></label>
        <p>${h(spec.summary)}。固定生成合成数据，不运行论文代码或加载论文数据集</p>
        <div class="rt-params">${Object.entries(task.config).filter(([k]) => k !== "template").map(([k, v]) =>
          `<label>${h(labels[k] || k)}<input data-config="${h(k)}" ${draft ? "" : "readonly"} value="${h(v)}" inputmode="${Array.isArray(v) ? "text" : "numeric"}"></label>`).join("")}</div>
        <p>多组参数用逗号分隔。<span data-budget>${task.local ? `执行预算　<strong>${h(task.local.budget)}</strong>` : "保存后显示最终组数和运行预算"}</span></p>
        ${!draft ? "" : `<div class="rt-actions">${btn("save", "保存清单并核对", "secondary")}<span data-saved>${task.id && task.local ? "已保存" : "尚未保存"}</span></div>
        ${blocked ? `<p class="rt-attention">${h(blocked)}</p>` : ""}
        <div data-execute ${!task.local ? "hidden" : ""}>${task.missing?.length ?
          `<p class="rt-attention">待补　${task.missing.map(k => h(workspace.fields[k])).join("、")}</p>` :
          `<label class="rt-check"><input type="checkbox" data-consent>我已核对原文、设置、评价指标和预算，确认运行这次本地对照</label>
          ${btn("run", "确认并运行", "primary", "disabled" + (blocked ? " data-blocked" : ""))}`}</div>`}
      </section>`;
    }

    function runRows(run) {
      return (run.groups || []).map(g => g.relative_error
        ? {setting: `${g.dataset_id} · p=${g.p} · q=${g.q}`, label: "相对 Frobenius 误差", value: g.relative_error.median, ms: g.timing_ms.median}
        : {setting: g.dataset_name + " · " + g.setting, label: g.primary_label, value: g.primary.median, ms: g.time_ms.median});
    }

    function confirmed(p) {
      const entries = (p.experiment_revisions || []).filter(r => r.topic_id === p.direction_map.selected_topic_id);
      if (!entries.length) return "";
      const current = entries.at(-1);
      return `<section class="panel rt-panel research-tool"><span class="section-kicker">CONFIRMED REVISION</span>
        <h2>已确认的实验方案修订</h2><p>${h(current.text)}</p>
        <div class="rt-actions">${runLink(current.run_id)}${link("weekly", "准备周报")}</div>
        <details><summary>查看 ${entries.length} 次确认记录</summary>${[...entries].reverse().map(r =>
          `<p>${h(date(r.confirmed_at, true))} · ${h(r.text)}　${runLink(r.run_id)}</p>`).join("")}</details></section>`;
    }

    function revisionPanel(p) {
      const runs = [...(p.experiments || [])].reverse();
      if (!runs.length) return "";
      return `<section class="panel rt-panel research-tool" id="rt-revision">
        <span class="section-kicker">EXPERIMENT REVIEW</span>
        ${head("", "用实测结果修订研究方案", link("weekly", "记录失效条件与准备周报"))}
        <p>选择当前选题下的一次实验，在本地生成下一步建议。核对、编辑并确认后写入研究计划和决策包</p>
        <label>实验记录<select data-rt="revision-source">${runs.map(r => opt(r.id, `${date(r.finished_at || r.created_at, true)} · ${r.template_title || "随机 SVD"} · ${r.status === "success" ? "已完成" : "执行失败"} · ${r.id.slice(0,8)}`, r.id === revisionRun)).join("")}</select></label>
        ${btn("suggest", "预览本地方案修订", "secondary")}<div data-proposal></div>
      </section>`;
    }

    async function revisionAction(el) {
      const panel = el.closest("#rt-revision");
      const target = one("[data-proposal]", panel);
      const run = one('[data-rt="revision-source"]', panel).value;
      const path = "/experiments/" + id(run) + "/revision";
      if (el.dataset.rt === "revision-source") { target.innerHTML = ""; return; }
      if (el.dataset.rt === "suggest") {
        const draft = await api(base(project().id) + path);
        if (one('[data-rt="revision-source"]', panel).value !== run) return;
        target.innerHTML = `<div class="rt-comparison"><strong>${h(draft.topic_title)}</strong>
          <p>${h(draft.config)}</p><p>${h(draft.summary)}　${runLink(run)}</p>
          ${draft.previous ? `<p>上一版 · ${h(draft.previous)}</p>` : ""}
          <label>确认后采用的下一步<textarea rows="3" maxlength="800">${h(draft.suggestion)}</textarea></label>
          <div class="rt-actions">${btn("apply-revision", "确认写入研究计划", "primary", `data-revision="${h(draft.revision)}"`)}
          ${btn("discard", "放弃本次修改", "quiet")}</div></div>`;
        return;
      }
      if (el.dataset.rt === "discard") { target.innerHTML = ""; return; }
      const result = await write(path, {revision: el.dataset.revision, text: one("textarea", target).value, confirmed: true});
      const current = one("#rt-revision [data-proposal]");
      if (current && project()?.id === result.id) {
        current.innerHTML = confirmed(result);
        current.scrollIntoView({block: "center"});
      }
      toast("已更新研究计划、决策包与周报依据");
    }

    function outcome() {
      const run = by(project().experiments, task.run_id);
      if (!run) return "";
      const rows = runRows(run), original = task.fields.result;
      return `<section class="panel rt-panel" id="rt-outcome">
        ${head("04", "原文与实测对照", runLink(run.id))}
        ${run.status === "failed" ? `<p class="rt-attention">${h(run.error?.message || "未取得可用结果")} · 已进入避坑库</p>` :
          `<div class="rt-results"><div><small>原文结果</small><blockquote>${h(original.anchor?.quote || "未定位原文结果，仅保留实测")}</blockquote>
          ${locate(original.anchor)}${original.supplement ? `<p>研究者补充 · ${h(original.supplement)}</p>` : ""}</div>
          <div><small>本机实测 · 各组中位数</small>
          <p>${h(rows[0]?.label)}</p><div class="rt-scroll"><table><thead><tr><th>配置</th><th>实测</th><th>耗时 ms</th></tr></thead>
          <tbody>${rows.map(r => `<tr><td>${h(r.setting)}</td><td>${fmt(r.value)}</td><td>${fmt(r.ms)}</td></tr>`).join("")}</tbody></table></div>${runLink(run.id, "csv")}</div></div>
          ${(task.comparisons || []).map(c => `<div class="rt-comparison"><strong>${h(c.measured.setting)}</strong>
            <p>${c.comparable ? `原文 ${h(c.original)}　实测 ${fmt(c.measured.value)}　差值（实测减原文）${fmt(c.difference)}` : `实测 ${fmt(c.measured.value)} · 定性对照`}</p>
            <p>${h(c.note)}</p></div>`).join("")}
          <label>选择一组实测配置<select data-group>${rows.map((r, i) => opt(i, r.setting + " · " + fmt(r.value))).join("")}</select></label>
          ${original.anchor ? `<label class="rt-check"><input type="checkbox" data-comparable>确认数据条件、指标和单位可比，计算数值差</label>
            <label data-number-wrap hidden>原文中的数值<input data-number maxlength="40" placeholder="包含百分号时请原样填写"></label>` : ""}
          <label>差异与限制<textarea rows="2" maxlength="600" data-difference placeholder="记录数据生成方式、评价口径或结果差异"></textarea></label>
          ${btn("compare", "保存对照记录", "primary")}`}
        <div class="rt-actions">${btn("duplicate", "复制清单调整参数")}${btn("numeric", "查看实验与修订入口")}${link("weekly", "准备周报")}</div>
      </section>`;
    }

    function paintTask(focus) {
      const draft = task.status === "draft";
      rep.innerHTML = toolbar() + taskMenu() + `<section class="panel rt-panel">
        ${head("01", task.target, `<span>${statuses[task.status]}</span>`)}
        <p>${h(task.paper)} · 第 ${task.first_page}–${task.last_page} 页</p>
        <details><summary>正文指纹与复现范围</summary><p>${h(paper.filename)} · SHA-256 ${h(task.file_sha256)}</p>
        <p>页码和字符区间指向已导入的文本。原句只作定位，补充说明和模板条件均由研究者决定</p></details>
        </section>${draft ? "" : outcome()}
        <section class="panel rt-panel">${head("02", "核对原文与缺项", draft ? btn("fill", "缺项采用模板条件") : "")}
          <p>${draft ? "逐项采纳原句或补充说明。选用模板条件会明确标为本地设置，原文结果可留空" : "运行时的原文、补充说明与实际采用的模板设置"}</p>
          <div class="rt-field rt-labels"><span>条件</span><span>论文原文与研究者补充</span><span>本地模板</span></div>
          ${Object.keys(workspace.fields).map(conditionRow).join("")}
        </section>${configPanel()}`;
      rep.dataset.version = project().id + project().updated_at;
      if (focus) one(focus, rep)?.scrollIntoView({block: "center"});
    }

    function dirty() {
      delete task.local;
      const area = one("[data-execute]", rep);
      if (area) area.hidden = true;
      const saved = one("[data-saved]", rep);
      if (saved) saved.textContent = "修改后请重新保存并核对";
      const budget = one("[data-budget]", rep);
      if (budget) budget.textContent = "请保存后重新核对预算";
      for (const el of all("[data-field]", rep)) {
        const key = el.dataset.field, item = task.fields[key];
        const label = one("[data-status]", el);
        label.textContent = item.anchor ? "已选原句" : item.supplement.trim() ? "人工补充" : item.use_template ? "采用模板" : key === "result" ? "可选" : "待补";
        label.classList.toggle("rt-attention", label.textContent === "待补");
        if (key !== "result") one("[data-local]", el).textContent = localSetting(key);
      }
    }

    function config() {
      const data = {};
      const defaults = by(workspace.templates, task.template).defaults;
      for (const input of all("[data-config]", rep)) {
        const key = input.dataset.config, parts = input.value.trim().split(/[\s，,]+/);
        if (!parts.every(v => /^\d+$/.test(v)) || (!Array.isArray(defaults[key]) && parts.length !== 1)) {
          input.focus();
          throw new Error("请检查" + labels[key] + "，使用整数并用逗号分组");
        }
        data[key] = Array.isArray(defaults[key]) ? parts.map(Number) : Number(parts[0]);
      }
      return data;
    }

    function exactAnchor(container) {
      const quote = one("[data-quote]", container).value.trim(), pageNumber = Number(one("[data-page]", container).value);
      if (!quote) throw new Error("请粘贴要定位的原句");
      for (const page of paper.pages.slice(task.first_page - 1, task.last_page)) {
        if (pageNumber && page.number !== pageNumber) continue;
        const offset = page.text.indexOf(quote);
        if (offset < 0) continue;
        const start = [...page.text.slice(0, offset)].length;
        return {page: page.number, start, end: start + [...quote].length, quote, document_id: paper.id,
          file_sha256: paper.file_sha256, page_sha256: page.text_sha256};
      }
      throw new Error("在所选页内未找到完全一致的原句，请检查空格、换行和页码");
    }


    function reportBar() {
      return toolbar() + `<div class="rt-toolbar rt-subbar"><label>选择周内任意一天<input type="date" data-rt="date" value="${h(viewed?.start || report.start)}"></label>
        <label>已确认的周报<select data-rt="archive">${opt("", "编辑本周草稿", !viewed)}
        ${[...(project().weekly_reports || [])].reverse().map(row => opt(row.id, row.start + " · " + date(row.confirmed_at, true) + " 确认", viewed?.id === row.id)).join("")}</select></label>
        ${btn("today", "回到本周")}</div>`;
    }

    function sourceList(row, archive = false) {
      return row.items.map((item, i) => {
        const run = item.run_id ? by(project().experiments, item.run_id) : null;
        const info = item.key.startsWith("experiment/") && run;
        const refs = (project().experiment_observations || []).filter(o => o.run_id === item.run_id);
        return `<div class="rt-record" id="rt-ref-${i}">
          <div class="rt-entry">
            ${archive ? "" : `<input type="checkbox" data-key="${h(item.key)}" aria-label="选入${h(item.label)}" ${edited.selected.includes(item.key) ? "checked" : ""}>`}
            <div><small class="${item.failed ? "rt-attention" : ""}">R${i + 1}　${h(item.day)} · ${h(item.label)}${item.example ? " · 案例预置" : ""}</small>
              <div>${h(compact(item.summary, 180))}</div>
              <details><summary>查看依据与记录编号</summary>
                <p>${h(item.summary)}</p>${item.detail ? `<p>${h(item.detail)}</p>` : ""}
                <p class="rt-mono">${h(item.key)} · ${h(date(item.created_at, true))}</p>
                <div class="rt-actions">${locate(item.anchor)}${run ? runLink(run.id) : ""}
                  ${item.task_id ? btn("trace", "打开复现任务", "quiet", `data-task="${h(item.task_id)}"`) : ""}</div>
              </details>
              ${!archive && info ? `<details><summary>记录失效条件</summary>
                ${refs.map(r => `<p>${h(r.condition)} · ${h(r.reason)}</p>`).join("")}
                <label>条件<input maxlength="300" data-condition placeholder="哪种设置下未达到预期"></label>
                <label>现象与原因<textarea rows="2" maxlength="600" data-reason placeholder="写下观察结果，原因不明确时注明待查"></textarea></label>
                ${btn("observe", "保存到记录和避坑库", "secondary", `data-run="${h(run.id)}"`)}
              </details>` : ""}
            </div>
          </div>
        </div>`;
      }).join("") || "<p>该周还没有可选的研究记录。你可以先整理讨论问题和下周计划</p>";
    }

    function prompts(key) {
      const plans = key === "plans";
      return edited[key].map((row, n) => `<div class="rt-prompt" data-list="${key}" data-row="${n}">
        <div class="rt-line"><strong>${plans ? "任务" : "问题"} ${n + 1}</strong>
          ${btn("remove", "移除", "quiet")}</div>
        <label>${plans ? "下周任务" : "需要导师反馈的问题"}<textarea rows="2" maxlength="300" data-prop="text">${h(row.text)}</textarea></label>
        <label>依据<select data-prop="source">${opt("project", "当前项目 · " + report.project_title, row.source === "project")}
          ${report.items.map((item, index) => opt(item.key, `R${index + 1} · ${item.label} · ${compact(item.summary, 30)}`, item.key === row.source)).join("")}
        </select></label>
        ${plans ? `<label>待补条件<input data-prop="needs" maxlength="300" value="${h(row.needs)}" placeholder="例如 同一数据划分与可用算力"></label>` : ""}
      </div>`).join("") || `<p>暂未添加${plans ? "任务" : "问题"}</p>`;
    }

    function editReport(keep = false) {
      viewed = null;
      if (!keep) edited = {selected: report.items.filter(i => !i.example).map(i => i.key),
        questions: structuredClone(report.questions), plans: structuredClone(report.plans)};
      week.innerHTML = reportBar() + `<section class="panel rt-panel">
        ${head("01", "本周研究记录", btn("reload", "刷新本周记录"))}
        <p>${report.start} — ${report.end} · 北京时间　<span data-count>${edited.selected.length}</span> / ${report.items.length} 条入选</p>
        <p>勾选要带到组会的内容。案例预置摘录默认不选，真实实验和失败条件会保留参数</p>
        ${sourceList(report)}
        <div class="rt-actions">${link("literature", "阅读文献")}${link("experiments", "查看实验")}${link("replication", "复现实验")}</div>
        </section><div class="rt-grid rt-edit">
          <section class="panel rt-panel">${head("02", "待讨论问题", btn("question", "添加问题"))}
            <div data-prompts="questions">${prompts("questions")}</div></section>
          <section class="panel rt-panel">${head("03", "下周计划", btn("plan", "添加任务"))}
            <div data-prompts="plans">${prompts("plans")}</div></section>
        </div>
        <section class="panel rt-panel">${head("04", "核对组会简报")}
          <p>问题与任务是可编辑的建议。确认后保留当时的依据、参数和原句，打印版只显示摘要，完整内容可下载</p>
          ${btn("preview", "预览一页简报", "primary")}</section><div data-preview></div>`;
      week.dataset.version = project().id + project().updated_at;
    }

    function selectedBrief() {
      const items = report.items.filter(i => edited.selected.includes(i.key));
      const sources = new Set(["project", ...edited.selected]);
      for (const row of [...edited.questions, ...edited.plans]) {
        if (!sources.has(row.source)) throw new Error("请勾选问题和任务所依赖的研究记录，或重新选择依据");
        if (!row.text.trim() || ("needs" in row && !row.needs.trim())) throw new Error("请补齐空白问题、任务和待补条件，或移除相应条目");
      }
      if (!items.length && !edited.questions.length && !edited.plans.length) throw new Error("请选入研究记录或添加问题、计划");
      return {...report, ...edited, items};
    }

    function sheet(row) {
      const index = key => key === "project" ? "项目" : "R" + ((row.id ? row : report).items.findIndex(i => i.key === key) + 1);
      const past = row.items.filter(item => !item.failed);
      const failed = row.items.filter(item => item.failed);
      const section = (title, items, kind, limit) => {
        const entries = items.slice(0, limit).map(r => {
          if (kind === "record") {
            const measured = r.key.startsWith("experiment/") && !r.failed;
            const condition = r.key.startsWith("observation/") ? r.detail.split(" · ")[0] : r.detail;
            return `<li><b>${index(r.key)} · ${h(r.label)}</b>　${h(measured ? r.summary : compact(r.summary, 70))}${r.failed && condition ? `<small>${h(compact(condition, 52))}</small>` : ""}</li>`;
          }
          return `<li>${h(compact(r.text, 60))} <b>〔${index(r.source)}〕</b>${r.needs ? `<small>待补 · ${h(compact(r.needs, 48))}</small>` : ""}</li>`;
        });
        return `<section><h3>${title}<span>${items.length}</span></h3><ul>${entries.join("") || "<li>本周未填写</li>"}</ul>
          ${items.length > limit ? `<small>另有 ${items.length - limit} 条，见完整记录</small>` : ""}</section>`;
      };
      return `<article class="rt-paper" aria-label="一页组会简报">
        <div class="rt-paperhead"><span>VERITHEO　/　研证</span><span>${row.id ? "已确认" : "待确认草稿"}</span></div>
        <h2>${h(compact(row.project_title, 46))}</h2>
        <p>组会周报　${h(row.start)} — ${h(row.end)}　·　${row.items.length} 条研究记录</p>
        ${section("本周进展与阅读材料", past, "record", 4)}
        ${section("失败尝试与失效条件", failed, "record", 2)}
        ${section("待讨论问题", row.questions, "question", 2)}
        ${section("下周计划", row.plans, "plan", 2)}
        <div class="rt-foot">R 编号对应所附研究记录　·　${row.backup_restore || row.restored_sources || project().backup_restore ? "含备份快照，未重新核验" : "各项依据可在研究周报中回查"}</div>
      </article>`;
    }

    function preview() {
      const row = selectedBrief(), el = one("[data-preview]", week);
      el.innerHTML = sheet(row) + `<div class="rt-actions rt-confirm">
        <label class="rt-check"><input type="checkbox" data-approve>我已核对入选记录、问题和计划</label>
        ${btn("confirm", "确认并归档", "primary", "disabled")}</div>`;
      el.scrollIntoView({block: "start"});
    }

    function archive(row) {
      viewed = row;
      week.innerHTML = reportBar() + `<div class="rt-actions rt-confirm">
        <span>${h(date(row.confirmed_at, true))} 已确认</span>${btn("print", "打印 / 存为 PDF", "primary")}
        <a class="button button-secondary button-small" href="${base(project().id)}/weekly-reports/${id(row.id)}/export">下载完整 Markdown</a>
        ${btn("revise", "以此为基础再编辑")}</div>${sheet(row)}
        <section class="panel rt-panel">${head("01", "完整依据与参数")}${sourceList(row, true)}</section>
        <section class="panel rt-panel">${head("02", "全部讨论问题与下周计划")}
          ${[...row.questions, ...row.plans].map(r => `<div class="rt-comparison"><strong>${r.needs ? "计划" : "问题"} · ${h(r.text)}</strong>
          ${r.needs ? `<p>待补 · ${h(r.needs)}</p>` : ""}
          ${r.source === "project" ? `<p>依据 · ${h(row.project_title)}</p>` : `<a class="text-button" href="#rt-ref-${row.items.findIndex(i => i.key === r.source)}" data-rt="ref">回查依据 ↑</a>`}</div>`).join("")}
        </section>`;
      week.dataset.version = project().id + project().updated_at;
      week.scrollIntoView({block: "start"});
    }


    function openTask(row) {
      task = structuredClone(row);
      paper = by(project().paper_documents, task.document_id);
      choices = {};
      if (task.status === "draft") return extract(task, task);
      paintTask();
    }

    async function handle(node, action, el) {
      const view = node === rep ? "replication" : "weekly";
      if (action === "project") {
        if (el.value) await openProject(el.value, view);
        return;
      }
      if (action === "refresh") {
        if (project()) {
          delete node.dataset.version;
          await openProject(project().id, view);
        } else await show(view, true);
        return;
      }
      if (action === "example") {
        const p = await write("/api/evaluation/tasks/task_a_rsvd/create", {}, true);
        await openProject(p.id, view);
        return;
      }
      if (view === "replication") {
        if (action === "numeric") {
          revisionRun = task.run_id;
          chooseValidationMode("numeric");
          setView("experiments");
          return;
        }
        if (action === "new" || (action === "task" && !el.value)) { startPaper(); return; }
        if (action === "task") { await openTask(by(project().replication_tasks, el.value)); return; }
        if (action === "paper") {
          const count = by(project().paper_documents, el.value).pages.length;
          one("[data-first]", rep).value = 1;
          one("[data-last]", rep).value = count;
          for (const input of all("input[type=number]", rep)) input.max = count;
          return;
        }
        if (action === "extract") {
          const target = one("[data-target]", rep);
          if (!target.value.trim()) { target.focus(); throw new Error("请先写明要复现的实验或图表"); }
          await extract({document_id: one('[data-rt="paper"]', rep).value, target: target.value,
            first_page: Number(one("[data-first]", rep).value), last_page: Number(one("[data-last]", rep).value)});
          return;
        }
        if (action === "template") {
          task.template = el.value;
          task.config = structuredClone(by(workspace.templates, task.template).defaults);
          for (const row of Object.values(task.fields)) row.use_template = false;
          dirty();
          paintTask("#rt-config");
          return;
        }
        if (["choose", "clear", "manual"].includes(action)) {
          const container = el.closest("[data-field]"), key = container.dataset.field;
          const anchor = action === "manual" ? exactAnchor(container) : action === "choose" ? choices[key][Number(el.dataset.index)] : null;
          task.fields[key].anchor = anchor;
          if (anchor) task.fields[key].use_template = false;
          dirty();
          container.outerHTML = conditionRow(key);
          one(`[data-field="${key}"]`, rep).scrollIntoView({block: "nearest"});
          return;
        }
        if (action === "fill") {
          for (const [key, row] of Object.entries(task.fields)) {
            if (key !== "result" && !row.anchor && !row.supplement.trim()) {
              row.use_template = true;
              one(`[data-field="${key}"] [data-local-check]`, rep).checked = true;
            }
          }
          dirty();
          toast("缺项已采用本地条件，请在下方核对真实执行参数");
          return;
        }
        if (action === "save") {
          const result = await write("/replications", {id: task.id, revision: task.revision, document_id: task.document_id,
            target: task.target, first_page: task.first_page, last_page: task.last_page, fields: task.fields,
            template: task.template, config: config()});
          task = structuredClone(by(project().replication_tasks, result.task_id));
          paintTask("#rt-config");
          toast(task.missing.length ? "清单已保存，还有 " + task.missing.length + " 项待补" : "已保存，请核对预算后确认执行");
          return;
        }
        if (action === "run") {
          if (!one("[data-consent]", rep).checked) throw new Error("请先确认运行条件");
          const taskId = task.id;
          await write("/replications/" + id(taskId) + "/run", {revision: task.revision, confirmed: true});
          task = by(project().replication_tasks, taskId);
          paintTask("#rt-outcome");
          toast(task.status === "success" ? "运行完成，已写入实验工作台" : "执行失败，已保留失败记录", task.status !== "success");
          return;
        }
        if (action === "compare") {
          const taskId = task.id;
          await write("/replications/" + id(taskId) + "/comparisons", {
            group: Number(one("[data-group]", rep).value), note: one("[data-difference]", rep).value,
            comparable: !!one("[data-comparable]", rep)?.checked, original: one("[data-number]", rep)?.value
          });
          task = by(project().replication_tasks, taskId);
          paintTask("#rt-outcome");
          toast("实测差异已写入复现任务和本周记录");
          return;
        }
        if (action === "duplicate") {
          const draft = {document_id: task.document_id, target: task.target, first_page: task.first_page,
            last_page: task.last_page, fields: task.fields, template: task.template, config: task.config, status: "draft",
            paper: task.paper, file_sha256: task.file_sha256};
          await extract(draft, draft);
          return;
        }
      }
      if (action === "archive") {
        if (el.value) archive(by(project().weekly_reports, el.value));
        else editReport();
        return;
      }
      if (action === "ref") {
        const row = one(el.getAttribute("href"), week);
        one("details", row).open = true;
        row.scrollIntoView({block: "center"});
        return;
      }
      if (action === "trace") {
        const pid = project().id;
        setView("replication");
        if (!workspace || rep.dataset.version !== pid + project().updated_at) await show("replication", true);
        if (project()?.id === pid && workspace) await openTask(by(project().replication_tasks, el.dataset.task));
        rep.scrollIntoView({block: "start"});
        return;
      }
      if (["date", "today", "reload"].includes(action)) {
        await show("weekly", true, action === "today" ? "" : action === "date" ? el.value : report.start);
        return;
      }
      if (action === "observe") {
        const section = el.closest("details");
        await write("/experiments/" + id(el.dataset.run) + "/observations", {
          condition: one("[data-condition]", section).value, reason: one("[data-reason]", section).value
        });
        const previous = new Set(report.items.map(r => r.key));
        report = await api(base(project().id) + "/weekly-reports/preview?day=" + id(report.start));
        edited.selected.push(...report.items.filter(r => !previous.has(r.key) && r.key.startsWith("observation/")).map(r => r.key));
        editReport(true);
        toast("已进入避坑库，按记录日期归入相应周报");
        return;
      }
      if (action === "revise") {
        const old = viewed, pid = project().id;
        const fresh = await api(base(pid) + "/weekly-reports/preview?day=" + id(old.start));
        if (project()?.id !== pid) return;
        report = fresh;
        edited = {selected: old.items.map(r => r.key), questions: structuredClone(old.questions), plans: structuredClone(old.plans)};
        editReport(true);
        return;
      }
      if (["question", "plan", "remove"].includes(action)) {
        const parent = el.closest("[data-list]");
        const key = parent?.dataset.list || (action === "plan" ? "plans" : "questions");
        if (action === "remove") edited[key].splice(Number(parent.dataset.row), 1);
        else edited[key].push({text: "", source: edited.selected[0] || "project", ...(key === "plans" ? {needs: ""} : {})});
        const wrap = one(`[data-prompts="${key}"]`, week);
        wrap.innerHTML = prompts(key);
        one("[data-preview]", week).innerHTML = "";
        if (action !== "remove") all("textarea", wrap).at(-1)?.focus();
        return;
      }
      if (action === "preview") preview();
      if (action === "confirm") {
        if (!one("[data-approve]", week).checked) throw new Error("请先确认周报");
        selectedBrief();
        await write("/weekly-reports", {...edited, start: report.start, revision: report.revision, confirmed: true});
        archive(project().weekly_reports.at(-1));
        toast("已保存确认版，可以打印或下载完整周报");
      }
      if (action === "print") window.print();
    }

    rep.addEventListener("input", e => {
      const el = e.target;
      if (el.matches("[data-consent]")) {
        const run = one('[data-rt="run"]', rep);
        run.disabled = !el.checked || run.hasAttribute("data-blocked");
      }
      if (el.matches("[data-comparable]")) one("[data-number-wrap]", rep).hidden = !el.checked;
      const key = el.closest("[data-field]")?.dataset.field;
      if (el.matches("[data-supplement]")) task.fields[key].supplement = el.value;
      if (el.matches("[data-local-check]")) task.fields[key].use_template = el.checked;
      if (el.matches("[data-supplement],[data-local-check],[data-config]")) dirty();
    });
    week.addEventListener("input", e => {
      const el = e.target;
      if (el.matches("[data-approve]")) {
        one('[data-rt="confirm"]', week).disabled = !el.checked;
        return;
      }
      if (el.matches("[data-key]")) {
        edited.selected = all("[data-key]:checked", week).map(node => node.dataset.key);
        one("[data-count]", week).textContent = edited.selected.length;
      }
      if (el.matches("[data-prop]")) {
        const row = el.closest("[data-row]").dataset;
        edited[row.list][Number(row.row)][el.dataset.prop] = el.value;
      }
      if (el.matches("[data-key],[data-prop]")) one("[data-preview]", week).innerHTML = "";
    });

    for (const node of [rep, week]) {
      const dispatch = async e => {
        const el = e.target.closest("[data-rt]");
        if (!el || el.disabled || (e.type === "click") !== el.matches("button,a")) return;
        e.preventDefault();
        if (busy || node.hasAttribute("aria-busy")) return;
        const action = el.dataset.rt;
        node.setAttribute("aria-busy", "true");
        const label = el.textContent;
        if (el.matches("button")) {
          el.disabled = true;
          if (action === "run") el.textContent = "正在隔离运行…";
          if (action === "extract" || action === "example") el.textContent = "正在读取论文…";
        }
        try { await handle(node, action, el); }
        catch (error) { toast(error.message || "操作未完成，请重新读取", true); }
        finally {
          node.removeAttribute("aria-busy");
          if (el.matches("button")) { el.disabled = false; el.textContent = label; }
        }
      };
      node.addEventListener("click", dispatch);
      node.addEventListener("change", dispatch);
    }
    for (const type of ["click", "change"]) one("#experiments-content").addEventListener(type, async event => {
      const el = event.target.closest("#rt-revision [data-rt]");
      if (!el || el.disabled || (type === "click") !== el.matches("button")) return;
      el.disabled = true;
      try { await revisionAction(el); } catch (error) { toast(error.message, true); }
      finally { el.disabled = false; }
    });
    return {show, revisionPanel, confirmed};
  }
  return {create};
})();
