"use strict";

// Research Heartbeat view. Self-contained: app.js only calls YanzhengHeartbeat.show().
(() => {
  const PRESETS = [
    ["随机低秩逼近", "randomized low-rank approximation"],
    ["大模型 LoRA 微调", "LoRA fine-tuning"],
    ["一阶凸优化", "accelerated convex optimization"],
    ["核方法近似", "Nystrom kernel approximation"],
    ["形式化证明", "Lean theorem proving"],
  ];
  const state = { data: null, loading: false, running: false, saving: false, draft: null, note: "", noteError: false, viewing: null };
  const root = () => document.getElementById("heartbeat-content");
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = value => { try { const url = new URL(String(value)); return ["https:", "http:"].includes(url.protocol) ? esc(url.href) : null; } catch { return null; } };
  const when = value => {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return esc(value || "");
    return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  };

  async function call(path, options = {}) {
    let response;
    try { response = await fetch(path, { ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}) } }); }
    catch { throw new Error("暂时连接不到本地服务，请确认工作台已经启动。"); }
    let body;
    try { body = await response.json(); } catch { throw new Error("服务没有返回可读取的结果，请稍后重试。"); }
    if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : `这一步没有完成（${response.status}）。`);
    return body;
  }

  function adopt(data) {
    state.data = data;
    const s = data.settings || {};
    state.draft = { enabled: !!s.enabled, run_at: s.run_at || "08:30", providers: Array.isArray(s.providers) && s.providers.length ? [...s.providers] : ["arxiv", "crossref"],
                    interests: (s.interests || []).map(i => ({ label: i.label, keywords: i.keywords })) };
    if (!state.viewing || !data.history?.some(h => h.id === state.viewing.id)) state.viewing = data.latest || null;
  }

  async function load() {
    state.loading = true; render();
    try { adopt(await call("/api/heartbeat")); state.note = ""; }
    catch (error) { state.note = error.message; state.noteError = true; }
    finally { state.loading = false; render(); }
  }

  function syncDraft() {
    const form = document.getElementById("heartbeat-settings");
    if (!form || !state.draft) return;
    state.draft.enabled = form.querySelector('[name="enabled"]').checked;
    state.draft.run_at = form.querySelector('[name="run_at"]').value || "08:30";
    state.draft.providers = Array.from(form.querySelectorAll('[name="provider"]:checked')).map(el => el.value);
    state.draft.interests = Array.from(form.querySelectorAll(".hb-interest-row")).map(row => ({
      label: row.querySelector('[name="label"]').value.trim(), keywords: row.querySelector('[name="keywords"]').value.trim() }));
  }

  async function save() {
    syncDraft();
    state.saving = true; render();
    try {
      adopt(await call("/api/heartbeat/settings", { method: "PUT", body: JSON.stringify({ ...state.draft, interests: state.draft.interests.filter(i => i.label || i.keywords) }) }));
      state.note = state.draft.enabled ? "设置已保存：平台会在每天设定的时间自动检索。" : "设置已保存；每日自动运行目前处于关闭状态。";
      state.noteError = false;
    } catch (error) { state.note = error.message; state.noteError = true; }
    finally { state.saving = false; render(); }
  }

  async function runNow() {
    state.running = true; state.note = "正在检索各关注方向的新论文，arXiv 每次请求间隔约 3 秒，请稍候……"; state.noteError = false; render();
    try {
      const data = await call("/api/heartbeat/run", { method: "POST", body: "{}" });
      adopt(data); state.viewing = data.briefing || data.latest;
      const s = state.viewing?.summary || {};
      state.note = `本次心跳完成：新论文 ${s.new_count || 0} 篇，与课题相关 ${s.related_count || 0} 篇，建议复核 ${s.review_count || 0} 篇。`;
      state.noteError = false;
    } catch (error) { state.note = error.message; state.noteError = true; }
    finally { state.running = false; render(); }
  }

  async function openBriefing(id) {
    try { state.viewing = await call(`/api/heartbeat/briefings/${encodeURIComponent(id)}`); render(); }
    catch (error) { state.note = error.message; state.noteError = true; render(); }
  }

  const pulse = active => `<svg class="hb-pulse ${active ? "is-live" : ""}" viewBox="0 0 220 48" aria-hidden="true"><path d="M0 24 H70 L80 24 L88 8 L98 40 L108 14 L116 24 H150 L158 24 L165 12 L173 36 L180 24 H220"/></svg>`;

  function statusLine() {
    const s = state.data?.settings || {}, sch = state.data?.scheduler || {};
    if (!sch.active) return "当前运行环境未启用自动调度，可手动运行一次心跳。";
    if (!s.enabled) return "每日自动运行未开启。添加关注方向并打开开关后保存即可。";
    return `已开启 · 每天 ${esc(s.run_at)} 自动运行${sch.next_run ? ` · 下次 ${esc(sch.next_run)}` : ""}${s.last_run_at ? ` · 上次 ${when(s.last_run_at)}` : ""}`;
  }

  function settingsForm() {
    const d = state.draft || { enabled: false, run_at: "08:30", providers: ["arxiv", "crossref"], interests: [] };
    const rows = d.interests.map((i, k) => `<div class="hb-interest-row">
        <label><span>方向名称</span><input name="label" maxlength="40" value="${esc(i.label)}" placeholder="例如：随机低秩逼近"></label>
        <label><span>英文检索关键词</span><input name="keywords" maxlength="120" value="${esc(i.keywords)}" placeholder="例如：randomized low-rank approximation"></label>
        <button type="button" class="icon-button hb-remove" data-hb-action="remove" data-index="${k}" aria-label="移除方向">×</button></div>`).join("");
    const used = new Set(d.interests.map(i => i.label));
    const chips = PRESETS.filter(([label]) => !used.has(label)).map(([label, kw]) =>
      `<button type="button" class="sample-chip" data-hb-action="preset" data-label="${esc(label)}" data-keywords="${esc(kw)}">${esc(label)} <span>+</span></button>`).join("");
    return `<form id="heartbeat-settings" class="panel hb-settings" novalidate>
      <div class="hb-section-head"><div><span class="section-kicker">FOLLOWED DIRECTIONS</span><h2>关注方向</h2></div><span class="hb-count">${d.interests.length} / 6</span></div>
      <p class="hb-hint">每个方向填一个名称和一组英文关键词。心跳会用关键词检索 arXiv 最近 3 天提交的论文与 Crossref 当年发表的论文，并去掉以前报告过的条目。</p>
      <div class="hb-interests">${rows || '<p class="hb-empty">还没有关注方向。可以从下面的常用方向开始，或手动添加。</p>'}</div>
      <div class="hb-add-row">${d.interests.length < 6 ? `<button type="button" class="button button-secondary button-small" data-hb-action="add">+ 添加方向</button>` : ""}<div class="hb-presets">${d.interests.length < 6 ? chips : ""}</div></div>
      <div class="hb-schedule">
        <label class="hb-switch"><input type="checkbox" name="enabled" ${d.enabled ? "checked" : ""}><span class="hb-switch-track"></span><span>每天自动运行</span></label>
        <label class="hb-time"><span>运行时间</span><input type="time" name="run_at" value="${esc(d.run_at)}" required></label>
        <fieldset class="hb-providers"><legend>检索来源</legend>
          <label><input type="checkbox" name="provider" value="arxiv" ${d.providers.includes("arxiv") ? "checked" : ""}> arXiv</label>
          <label><input type="checkbox" name="provider" value="crossref" ${d.providers.includes("crossref") ? "checked" : ""}> Crossref</label>
        </fieldset>
        <button type="submit" class="button button-primary" ${state.saving ? "disabled" : ""}>${state.saving ? '<span class="spinner" aria-hidden="true"></span>保存中' : "保存设置"}</button>
      </div>
    </form>`;
  }

  function briefingView(b) {
    if (!b) return `<section class="panel hb-briefing"><span class="section-kicker">DAILY BRIEFING</span><h2>每日简报</h2><p class="hb-empty">还没有简报。保存关注方向后，点击上方「立即运行一次」，或等待每天的定时运行。</p></section>`;
    const s = b.summary || {};
    const items = (b.items || []).map(item => {
      const url = safeUrl(item.url);
      const related = (item.related_projects || []).map(r => `<li class="${r.needs_review ? "needs-review" : ""}">
          <strong>${esc(r.project_title)}</strong>${r.needs_review ? '<span class="hb-badge">建议复核</span>' : ""}<span>${esc((r.reasons || []).join("；"))}</span></li>`).join("");
      return `<article class="hb-item">
        <div class="hb-item-meta"><span class="hb-tag">${esc(item.interest)}</span><span>${item.provider === "arxiv" ? "arXiv" : "Crossref"}</span>${item.year ? `<span>${esc(item.year)}</span>` : ""}</div>
        <h3>${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${esc(item.title)} ↗</a>` : esc(item.title)}</h3>
        ${item.authors?.length ? `<p class="hb-authors">${esc(item.authors.join(", "))}${item.authors.length >= 4 ? " 等" : ""}</p>` : ""}
        ${item.abstract ? `<p class="hb-abstract">${esc(item.abstract)}</p>` : ""}
        ${related ? `<ul class="hb-related">${related}</ul>` : ""}
      </article>`;
    }).join("");
    const log = (b.search_log || []).map(e => `<li><span>${esc(e.interest)} · ${e.provider === "arxiv" ? "arXiv" : "Crossref"}</span><span class="hb-log-${e.status === "failed" ? "failed" : "ok"}">${e.status === "failed" ? "未完成" : `返回 ${Number(e.result_count) || 0} 条`}</span></li>`).join("");
    return `<section class="panel hb-briefing">
      <div class="hb-section-head"><div><span class="section-kicker">DAILY BRIEFING · ${b.trigger === "scheduled" ? "定时运行" : "手动运行"}</span><h2>${when(b.created_at)} 的简报</h2></div></div>
      <div class="hb-stats">
        <div><strong>${Number(s.new_count) || 0}</strong><span>新论文</span></div>
        <div><strong>${Number(s.related_count) || 0}</strong><span>与课题相关</span></div>
        <div class="${s.review_count ? "is-alert" : ""}"><strong>${Number(s.review_count) || 0}</strong><span>建议复核</span></div>
        <div><strong>${Number(s.query_count) || 0}</strong><span>次检索${s.failed_count ? ` · ${Number(s.failed_count)} 次未完成` : ""}</span></div>
      </div>
      ${items ? `<div class="hb-items">${items}</div>` : '<p class="hb-empty">这次没有发现以前未报告过的新论文。</p>'}
      <details class="record-limitations"><summary>检索记录与说明</summary><ul class="hb-log">${log}</ul><ul class="hb-limits">${(b.limitations || []).map(l => `<li>${esc(l)}</li>`).join("")}</ul></details>
    </section>`;
  }

  function historyView() {
    const history = state.data?.history || [];
    if (history.length < 2) return "";
    return `<section class="panel hb-history"><span class="section-kicker">HISTORY</span><h2>往期简报</h2><ol>${history.map(h => `<li>
      <button type="button" class="text-button ${state.viewing?.id === h.id ? "is-current" : ""}" data-hb-action="open" data-id="${esc(h.id)}">${when(h.created_at)}</button>
      <span>${h.trigger === "scheduled" ? "定时" : "手动"} · 新论文 ${Number(h.summary?.new_count) || 0} · 建议复核 ${Number(h.summary?.review_count) || 0}</span></li>`).join("")}</ol></section>`;
  }

  function render() {
    const target = root();
    if (!target) return;
    if (state.loading && !state.data) { target.innerHTML = '<div class="loading-state"><span class="spinner" aria-hidden="true"></span>正在读取研究心跳……</div>'; return; }
    const hasInterests = (state.data?.settings?.interests || []).length > 0;
    const live = !!(state.data?.settings?.enabled && state.data?.scheduler?.active);
    target.innerHTML = `
      <section class="panel hb-hero">
        <div class="hb-hero-main">${pulse(live || state.running)}<div><h2>研究心跳</h2><p class="hb-status">${statusLine()}</p></div></div>
        <button type="button" class="button button-primary" data-hb-action="run" ${state.running || !hasInterests ? "disabled" : ""}>${state.running ? '<span class="spinner" aria-hidden="true"></span>正在检索' : "立即运行一次"}</button>
      </section>
      ${state.note ? `<div class="message ${state.noteError ? "is-error" : ""}" role="status">${esc(state.note)}</div>` : ""}
      <div class="hb-grid">
        <div class="hb-col-main">${briefingView(state.viewing)}${historyView()}</div>
        <div class="hb-col-side">${settingsForm()}</div>
      </div>`;
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-hb-action]");
    if (!button || !root()?.contains(button) || button.disabled) return;
    const action = button.dataset.hbAction;
    if (action === "run") { runNow(); return; }
    if (action === "open") { openBriefing(button.dataset.id); return; }
    syncDraft();
    if (!state.draft) return;
    if (action === "add" && state.draft.interests.length < 6) state.draft.interests.push({ label: "", keywords: "" });
    if (action === "preset" && state.draft.interests.length < 6) state.draft.interests.push({ label: button.dataset.label, keywords: button.dataset.keywords });
    if (action === "remove") state.draft.interests.splice(Number(button.dataset.index), 1);
    render();
  });
  document.addEventListener("submit", event => {
    if (event.target.id !== "heartbeat-settings") return;
    event.preventDefault();
    save();
  });

  window.YanzhengHeartbeat = { show() { if (!state.data && !state.loading) load(); else render(); } };
})();
