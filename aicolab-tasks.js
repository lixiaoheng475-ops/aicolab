"use strict";
// AICOLAB panel on the main page: tasks, rounds and results that AI clients wrote through
// AICOLAB (collab_private.r32_auto_jobs), plus the owner's approvals and reviews.
// Uses only owner-only RPCs. AI output shown here is research opinion, not a decision.
// 0032: settings and status (subscription usage pauses, queue stop), the shared protocol area,
// per-task limits (time, Claude steps, token budget), retry of a stopped task, handoffs and the
// research state. Every 0032 read fails soft, so before 0032 the page works as before.
// 0033: the owner sets each AI's model and reasoning effort on the approval card and in task details
// (only before the first round).
// 0037: Hank's review of a finished task: 採納結論 (saved as owner-approved memory), 退回再跑 (even number of extra
// rounds, 2 by default), 不採用, 封存 and 顯示已封存. Before 0037 the task has no owner_review field and none of
// this shows.
// 0039: 設定 > 建任務規則 shows the task rules from the database (public.r32_task_rules), the same list AI clients get from
// get_context. Before 0039 it says the database is not updated yet; nothing else changes.
(() => {
  if (typeof client === "undefined" || !client) return;
  const api = client;
  const $ = id => document.getElementById(id);
  const root = $("aicolab");
  if (!root) return;
  const make = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = String(text);
    if (cls) e.className = cls;
    return e;
  };
  // Every state says what it is and, when Hank has something to do, what to press.
  const STATES = {queued: "排隊中，會自動開始", running: "執行中，等它跑完", review: "跑完了，等你審閱：採納、退回再跑或不採用",
    hold: "停住了：按「重跑這一輪」或「取消任務」", cancelled: "已取消（完成）", done: "已審閱完成"};
  const ACTORS = {Codex: "Codex", ClaudeCode: "Claude Code"};
  let selected = null;
  let busy = false;
  let loadedOnce = false;
  // The result of a button shows at the top of the page and also next to the place that was pressed.
  const say = text => { $("ac-msg").textContent = text || ""; for (const e of document.querySelectorAll(".ac-say")) e.textContent = text || ""; };
  const sayLine = () => make("p", $("ac-msg").textContent, "ac-flag ac-say");

  async function call(name, args) {
    const r = await api.rpc(name, args || {});
    if (r.error) throw Object.assign(new Error(name), {status: r.status});
    return r.data;
  }
  function failText(e) {
    return "（" + (e && e.message ? e.message : "讀取") + " 失敗，HTTP " + (e && e.status !== undefined ? e.status : "?") + "）";
  }
  function button(text, fn, cls) {
    const b = make("button", text, cls);
    b.type = "button";
    b.addEventListener("click", async () => {
      if (busy) return;
      busy = true; b.disabled = true;
      try { await fn(); } catch (e) { say("操作沒有完成" + failText(e) + "。請按「重新整理 AI 任務」核對後再決定，不要連按。"); }
      finally { busy = false; b.disabled = false; }
    });
    return b;
  }
  const DECISIONS = {accepted: "已採納", rejected: "不採用"};
  function stateLabel(t, awaiting) {
    if (awaiting.has(t.id)) return "等你核准：到「待辦」按「核准執行」或「不核准」";
    let s = STATES[t.state] || t.state;
    if (t.state === "review" && DECISIONS[t.owner_decision]) s = "跑完了，" + DECISIONS[t.owner_decision] + "（完成）";
    if (t.paused && (t.state === "queued" || t.state === "running")) s += "（已暫停）";
    if (t.archived) s += "（已封存）";
    return s;
  }
  function empty(box) { box.replaceChildren(make("p", "沒有", "ac-muted")); }

  // Model settings (database 0031). Every read here fails soft: before 0031 the page works as before.
  const EFFORTS = {low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高", ultra: "極高"};
  function effortText(e) { return e ? (EFFORTS[e] ? EFFORTS[e] + "（" + e + "）" : e) : "預設"; }
  async function modelInfo(id) {
    try { return await call("r32_auto_model_info", {p_job: id}); } catch (e) { return null; }
  }
  function settingsText(m) {
    if (!m || !(m.codex_model || m.codex_reasoning_effort || m.claude_model || m.claude_reasoning_effort)) return "";
    return "Codex：" + (m.codex_model || "預設模型") + "，推理強度 " + effortText(m.codex_reasoning_effort) +
      "　Claude Code：" + (m.claude_model || "預設模型") + "，推理強度 " + effortText(m.claude_reasoning_effort);
  }
  function turnModelText(t) {
    if (!t || !t.recorded) return "";
    let s;
    if (t.model_source === "reported_by_claude") {
      s = "使用模型 " + t.actual_model + "（Claude 回報）";
      if (t.requested_model && t.requested_model !== t.actual_model) s += "，和指定的 " + t.requested_model + " 不同";
    } else if (t.model_source === "codex_flag") s = "指定模型 " + t.actual_model + "（Codex 不回報實際名稱；沒有改用其他模型）";
    else s = "Codex 預設模型（Codex 不回報名稱）";
    if (t.effort_source === "flag") s += " · 推理強度 " + effortText(t.applied_effort);
    else if (t.effort_source === "unsupported_by_cli") s += " · 推理強度：指定 " + t.requested_effort + "，但筆電上的 Claude Code 不支援，用了預設";
    else s += " · 推理強度預設";
    return s;
  }

  // ---------- 0033: the owner picks models before the first round ----------
  // Same allowlist as database 0031 (collab_private.r32_auto_model_ok); the database checks again on save.
  const CODEX_MODELS = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra",
    "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"];
  const CLAUDE_MODELS = ["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
  const BASE_EFFORTS = ["low", "medium", "high", "xhigh"];
  function codexEfforts(m) {
    if (!m || m === "gpt-5.5") return BASE_EFFORTS;
    if (m === "gpt-6-luna" || m === "gpt-5.6-luna") return BASE_EFFORTS.concat(["max"]);
    return BASE_EFFORTS.concat(["max", "ultra"]);
  }
  const CLAUDE_EFFORTS = BASE_EFFORTS.concat(["max"]);
  function fillSelect(sel, values, label, current, defaultLabel) {
    const list = values.slice();
    if (current && !list.includes(current)) list.push(current);
    const opts = [["", defaultLabel]].concat(list.map(v => [v, label(v)]));
    sel.replaceChildren(...opts.map(([v, t]) => { const o = make("option", t); o.value = v; return o; }));
    sel.value = current && list.includes(current) ? current : "";
  }
  function modelEditor(box, id, m, onSaved) {
    if (!m) return;
    const det = make("details");
    det.append(make("summary", "設定模型與推理強度"),
      make("p", "第一輪開始前都可以改，開始後就固定。選「預設」就是不指定，用該 AI 自己的預設。", "ac-muted"));
    const sel = {};
    for (const [k, text] of [["codex_model", "Codex 模型"], ["codex_reasoning_effort", "Codex 推理強度"],
      ["claude_model", "Claude Code 模型"], ["claude_reasoning_effort", "Claude Code 推理強度"]]) {
      sel[k] = make("select");
      det.append(make("label", text), sel[k]);
    }
    fillSelect(sel.codex_model, CODEX_MODELS, v => v, m.codex_model, "預設（不指定）");
    fillSelect(sel.codex_reasoning_effort, codexEfforts(m.codex_model), effortText, m.codex_reasoning_effort, "預設（不指定）");
    fillSelect(sel.claude_model, CLAUDE_MODELS, v => v, m.claude_model, "預設（不指定）");
    fillSelect(sel.claude_reasoning_effort, CLAUDE_EFFORTS, effortText, m.claude_reasoning_effort, "預設（不指定）");
    sel.codex_model.addEventListener("change", () => {
      const keep = sel.codex_reasoning_effort.value;
      const allowed = codexEfforts(sel.codex_model.value);
      fillSelect(sel.codex_reasoning_effort, allowed, effortText, allowed.includes(keep) ? keep : "", "預設（不指定）");
    });
    det.append(button("儲存模型設定", async () => {
      const v = k => sel[k].value || null;
      if (v("codex_reasoning_effort") && !codexEfforts(v("codex_model")).includes(v("codex_reasoning_effort"))) {
        say("這個 Codex 模型不支援推理強度 " + v("codex_reasoning_effort") + "。"); return;
      }
      const r = await call("r32_auto_job_models", {p_job: id, p_codex_model: v("codex_model"),
        p_codex_reasoning_effort: v("codex_reasoning_effort"), p_claude_model: v("claude_model"),
        p_claude_reasoning_effort: v("claude_reasoning_effort")});
      if (onSaved) onSaved(r);
      say("已儲存模型設定。");
    }));
    box.append(det);
  }
  const DEFAULT_MODELS = "模型：Codex 和 Claude Code 都用預設（沒有指定）";

  // ---------- 0032: limits per task ----------
  const LIMIT_FIELDS = [
    ["round_timeout_s", "每輪時間上限（秒，無程式庫）", 60, 1800],
    ["repo_round_timeout_s", "每輪時間上限（秒，讀程式庫）", 60, 3600],
    ["claude_max_steps", "Claude 每輪最多工具步數", 1, 100],
    ["token_budget", "整個任務的 token 預算（空白 = 不設）", 10000, 2000000000]];
  async function roundInfo(id) {
    try { return await call("r32_auto_round_info", {p_job: id}); } catch (e) { return null; }
  }
  function fmtTime(t) {
    if (!t) return "";
    const d = new Date(t);
    return isNaN(d) ? String(t) : d.toLocaleString("zh-TW", {timeZone: "Asia/Taipei", hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"}).replace(/\s+/g, " ");
  }
  function limitsSummary(lim, turns) {
    if (!lim) return "";
    // turns is the planned round count (a number); before 0037 the detail view passed the rounds list here
    const planned = typeof turns === "number" && Number.isFinite(turns) ? turns : null;
    const longest = planned === null ? null : Math.round(planned * lim.repo_round_timeout_s / 60);
    return "每輪上限 " + lim.round_timeout_s + " 秒（讀程式庫 " + lim.repo_round_timeout_s + " 秒）· Claude 每輪最多 " +
      lim.claude_max_steps + " 步 · token 預算 " + (lim.token_budget ? lim.token_budget.toLocaleString() + "（已用 " +
      Number(lim.tokens_used || 0).toLocaleString() + "）" : "不設（已用 " + Number(lim.tokens_used || 0).toLocaleString() + "）") +
      (planned === null ? "" : " · " + planned + " 輪最長約 " + longest + " 分鐘");
  }
  function limitsEditor(box, id, info, turns) {
    if (!info || !info.limits) return;
    const lim = info.limits;
    const summary = make("p", limitsSummary(lim, turns), "ac-muted");
    const det = make("details");
    det.append(make("summary", "調整這個任務的時間與預算"));
    const inputs = {};
    for (const [k, label, lo, hi] of LIMIT_FIELDS) {
      const l = make("label", label + "（" + lo + "～" + hi + "）");
      const i = make("input"); i.type = "number"; i.min = lo; i.max = hi;
      i.value = lim[k] === null || lim[k] === undefined ? "" : lim[k];
      inputs[k] = i; det.append(l, i);
    }
    det.append(button("儲存時間與預算", async () => {
      const v = {};
      for (const [k, label, lo, hi] of LIMIT_FIELDS) {
        const raw = inputs[k].value.trim();
        if (raw === "") { v[k] = null; continue; }
        const n = Number(raw);
        if (!Number.isInteger(n) || n < lo || n > hi) { say(label + " 要是 " + lo + "～" + hi + " 的整數。"); return; }
        v[k] = n;
      }
      const r = await call("r32_auto_job_limits", {p_job: id, p_round_timeout_s: v.round_timeout_s,
        p_repo_round_timeout_s: v.repo_round_timeout_s, p_claude_max_steps: v.claude_max_steps, p_token_budget: v.token_budget});
      summary.textContent = limitsSummary(r, turns);
      say("已儲存，下一輪開始生效。");
    }));
    box.append(summary, det);
  }

  // ---------- 0032: research state and handoffs ----------
  const CATS = {user_decision: "你的決定", fact: "事實", hypothesis: "假設", rejected: "已排除", open: "待解問題"};
  function renderState(box, id, st) {
    if (!st || !Array.isArray(st.items)) return;
    box.append(make("h4", "研究狀態（第 " + st.version + " 版，" + st.items.length + " 項）"));
    for (const c of Object.keys(CATS)) {
      const items = st.items.filter(x => x.category === c);
      if (!items.length) continue;
      box.append(make("h5", CATS[c] + "（" + items.length + "）"));
      for (const x of items) {
        const p = make("p", x.id + "：" + x.text);
        if (x.evidence !== undefined && x.evidence !== null) p.append(make("small", "　證據：" + JSON.stringify(x.evidence), "ac-muted"));
        if (c === "user_decision") p.append(" ", button("刪除", async () => {
          if (!confirm("刪除你的決定 " + x.id + "？")) return;
          await call("r32_auto_state_owner", {p_job: id, p_op: "remove", p_id: x.id, p_category: null, p_text: null});
          await load("已刪除。", id);
        }, "ac-no"));
        box.append(p);
      }
    }
    const t = make("textarea"); t.rows = 2; t.placeholder = "新增你的決定（AI 不能改或刪）";
    box.append(t, button("新增我的決定", async () => {
      if (!t.value.trim()) return;
      await call("r32_auto_state_owner", {p_job: id, p_op: "add", p_id: null, p_category: "user_decision", p_text: t.value.trim()});
      await load("已新增你的決定，下一輪 AI 會看到。", id);
    }));
  }
  const HANDOFF = [["goal", "這輪處理的問題"], ["findings", "結果"], ["methods", "做了什麼"], ["derivations", "推導"],
    ["evidence", "證據"], ["rejected", "已排除"], ["open", "未解問題"], ["conflicts", "和前面不同的地方"], ["next", "下一步"]];
  const STATUS = {in_progress: "進行中", needs_owner_decision: "需要你決定", blocked: "卡住", ready_for_review: "可以審閱"};
  function asText(v) { return typeof v === "string" ? v : JSON.stringify(v, null, 2); }
  function renderHandoff(box, t) {
    if (!t) return;
    if (t.handoff) {
      const d = make("details");
      d.append(make("summary", "交接內容" + (t.handoff.status ? "（" + (STATUS[t.handoff.status] || t.handoff.status) + "）" : "")));
      for (const [k, label] of HANDOFF) {
        const v = t.handoff[k];
        if (v === undefined || v === null || (Array.isArray(v) && !v.length)) continue;
        d.append(make("b", label));
        if (Array.isArray(v)) { const ul = make("ul"); for (const x of v) ul.append(make("li", asText(x))); d.append(ul); }
        else d.append(make("pre", asText(v)));
      }
      box.append(d);
    }
    if (Array.isArray(t.state_delta_rejected) && t.state_delta_rejected.length)
      box.append(make("small", "這輪有 " + t.state_delta_rejected.length + " 項狀態更新沒被接受：" +
        t.state_delta_rejected.map(r => r.why).join("；"), "ac-muted"), make("br"));
    if (t.usage) {
      const u = t.usage;
      box.append(make("small", "用量：" + (u.total_tokens === null || u.total_tokens === undefined ? "CLI 沒回報 token 數" :
        Number(u.total_tokens).toLocaleString() + " tokens") + (u.duration_s ? " · " + u.duration_s + " 秒" : "") +
        (u.tool_calls !== undefined ? " · 讀檔或搜尋 " + u.tool_calls + " 次" : ""), "ac-muted"), make("br"));
    }
  }

  // ---------- 0032: settings and status ----------
  async function renderSettings() {
    const box = $("ac-settings");
    if (!box) return;
    let s;
    try { s = await call("r32_auto_settings_get"); } catch (e) { box.replaceChildren(make("p", "讀取設定失敗" + failText(e), "ac-muted")); return; }
    box.replaceChildren();
    const has0032 = s && "codex_pause_until" in s;
    box.append(make("p", "AI 只用你 ChatGPT 方案內含的 Codex 用量和 claude.ai 方案內含的 Claude Code 用量，不用 API 金鑰、不買額度、不付費。" +
      "訂閱用量用完時，那個 AI 會自動暫停到重置時間，其他照常。", "ac-muted"));
    if (s.quota_blocked) {
      box.append(make("p", "整個佇列已停：上一輪遇到不明錯誤，要你確認後才會繼續。", "ac-flag"),
        has0032 ? button("確認後解除佇列停止", async () => {
          if (!confirm("解除佇列停止？停住的那個任務仍會停著，要另外按「重試這一輪」。")) return;
          await call("r32_auto_unblock"); await load("已解除佇列停止。", selected);
        }) : make("span", ""));
    } else box.append(make("p", s.paused ? "全部任務已暫停。" : "佇列正常。"));
    if (has0032) {
      for (const [actor, until, why] of [["Codex", s.codex_pause_until, s.codex_pause_reason], ["ClaudeCode", s.claude_pause_until, s.claude_pause_reason]]) {
        if (!until || new Date(until) <= new Date()) continue;
        const p = make("p", (ACTORS[actor]) + " 訂閱用量已用完，暫停到 " + fmtTime(until) + "。" + (why ? "（" + why + "）" : ""), "ac-flag");
        p.append(" ", button("現在恢復 " + ACTORS[actor], async () => {
          if (!confirm("現在恢復 " + ACTORS[actor] + "？如果用量還沒重置，下一輪會再停一次。")) return;
          await call("r32_auto_provider_resume", {p_actor: actor}); await load("已恢復。", selected);
        }));
        box.append(p);
      }
    }
    box.append(make("p", "今天已用輪數：全部 " + s.reserved_total + "/" + s.daily_total + " · Codex " + s.reserved_codex + "/" +
      s.codex_daily + " · Claude Code " + s.reserved_claude + "/" + s.claude_daily, "ac-muted"));
    const det = make("details");
    det.append(make("summary", "調整每日輪數"));
    const fields = [["daily_total", "每天全部輪數"], ["codex_daily", "每天 Codex 輪數"], ["claude_daily", "每天 Claude Code 輪數"]];
    const ins = {};
    for (const [k, label] of fields) {
      const i = make("input"); i.type = "number"; i.min = 0; i.value = s[k]; ins[k] = i;
      det.append(make("label", label), i);
    }
    const pause = make("input"); pause.type = "checkbox"; pause.checked = !!s.paused;
    const pl = make("label", " 暫停全部任務"); pl.prepend(pause);
    det.append(pl, button("儲存每日輪數", async () => {
      const v = fields.map(([k]) => Number(ins[k].value));
      if (v.some(n => !Number.isInteger(n) || n < 0)) { say("輪數要是 0 以上的整數。"); return; }
      await call("r32_auto_settings_set", {p_paused: pause.checked, p_total: v[0], p_codex: v[1], p_claude: v[2], p_poll: s.poll_seconds});
      await load("已儲存每日輪數。", selected);
    }));
    box.append(det);
  }

  // ---------- 0039: task rules (the same list AI clients read in get_context) ----------
  async function renderTaskRules() {
    const box = $("ac-task-rules");
    if (!box) return;
    let list;
    try { list = await call("r32_task_rules"); } catch (e) { box.replaceChildren(make("p", "資料庫還沒更新（0039），規則還看不到" + failText(e), "ac-muted")); return; }
    box.replaceChildren(make("p", "ChatGPT、Claude 建 AI 任務時要照這些規則；AI 呼叫 get_context 會讀到同一份。違反第 1～3 條的任務在建立時就會被拒絕，不會排進佇列。", "ac-muted"));
    const ol = make("ol");
    for (const r of Array.isArray(list) ? list : []) ol.append(make("li", r));
    box.append(ol);
  }

  // ---------- 0032: shared protocol area ----------
  const AIS = [["Codex", "Codex"], ["ClaudeCode", "Claude Code"], ["ChatGPT", "ChatGPT"], ["Claude", "Claude 網頁版"]];
  function protocolForm(p) {
    const f = make("article", undefined, "ac-item");
    const code = make("input"); code.value = p ? p.code : ""; code.placeholder = "編號，三位數字，例如 005"; code.maxLength = 3;
    if (p) code.disabled = true;
    const title = make("input"); title.value = p ? p.title : ""; title.placeholder = "名稱";
    const body = make("textarea"); body.rows = 10; body.value = p ? p.body : ""; body.placeholder = "內容（AI 每輪都會讀到）";
    const prio = make("input"); prio.type = "number"; prio.value = p ? p.priority : 50;
    const en = make("input"); en.type = "checkbox"; en.checked = p ? p.enabled : true;
    const projects = make("input"); projects.value = p ? (p.scope_projects || []).join(", ") : ""; projects.placeholder = "只用在這些專案（逗號分隔，空白 = 全部）";
    const ais = {};
    const aiBox = make("p", "給哪些 AI（都不勾 = 全部）：");
    for (const [k, label] of AIS) {
      const c = make("input"); c.type = "checkbox"; c.checked = !!(p && (p.scope_ais || []).includes(k)); ais[k] = c;
      const l = make("label", " " + label + "　"); l.prepend(c); aiBox.append(l);
    }
    const enl = make("label", " 啟用"); enl.prepend(en);
    f.append(make("label", "編號"), code, make("label", "名稱"), title, make("label", "內容"), body,
      make("label", "順序（數字小的先讀）"), prio, enl, make("label", "專案範圍"), projects, aiBox,
      button("儲存協議", async () => {
        if (!/^[0-9]{3}$/.test(code.value)) { say("編號要是三位數字。"); return; }
        if (!title.value.trim() || !body.value.trim()) { say("名稱和內容都要填。"); return; }
        const list = projects.value.split(",").map(x => x.trim()).filter(Boolean);
        await call("r32_protocol_save", {p_code: code.value, p_title: title.value.trim(), p_body: body.value, p_enabled: en.checked,
          p_scope_projects: list, p_scope_ais: AIS.map(([k]) => k).filter(k => ais[k].checked), p_priority: Number(prio.value) || 0});
        await renderProtocols(); say("協議 " + code.value + " 已儲存，下一輪開始生效。");
      }));
    if (p) f.append(button("刪除這個協議", async () => {
      if (!confirm("刪除協議 " + p.code + "「" + p.title + "」？刪除後 AI 不會再讀到。想暫時不用可以取消勾選「啟用」。")) return;
      await call("r32_protocol_delete", {p_code: p.code}); await renderProtocols(); say("已刪除協議 " + p.code + "。");
    }, "ac-no"));
    return f;
  }
  async function renderProtocols() {
    const box = $("ac-protocols");
    if (!box) return;
    let list;
    try { list = await call("r32_protocols_list"); } catch (e) { box.replaceChildren(make("p", "協議區還沒啟用或讀取失敗" + failText(e), "ac-muted")); return; }
    box.replaceChildren(make("p", "這裡的協議每一輪都會放進 Codex 和 Claude Code 的指示裡，也會在 ChatGPT、Claude 呼叫 AICOLAB 時讀到。", "ac-muted"));
    for (const p of list || []) {
      const d = make("details");
      d.append(make("summary", p.code + " " + p.title + (p.enabled ? "" : "（未啟用）") +
        ((p.scope_projects || []).length ? " · 專案 " + p.scope_projects.join(", ") : "") +
        ((p.scope_ais || []).length ? " · " + p.scope_ais.join(", ") : "")), protocolForm(p));
      box.append(d);
    }
    const add = make("details"); add.append(make("summary", "新增協議"), protocolForm(null)); box.append(add);
  }

  function renderApprovals(list) {
    const box = $("ac-approve");
    box.replaceChildren();
    if (!list.length) { empty(box); box.append(sayLine()); return; }
    box.append(sayLine());
    for (const x of list) {
      const item = make("article", undefined, "ac-item");
      item.append(make("b", x.title),
        make("p", (x.from || "") + (x.label ? "（" + x.label + "）" : "") + " 建立 · 專案 " + x.project +
          " · " + x.turns + " 輪 · 上傳 " + fmtTime(x.created_at), "ac-muted"),
        make("pre", x.goal));
      const settings = make("p", "", "ac-muted");
      const modelBox = make("div");
      item.append(settings, modelBox);
      modelInfo(x.task_id).then(m => {
        settings.textContent = m ? (settingsText(m) || DEFAULT_MODELS) : "";
        modelEditor(modelBox, x.task_id, m, r => { settings.textContent = settingsText(r) || DEFAULT_MODELS; });
      });
      const limBox = make("div");
      item.append(limBox);
      roundInfo(x.task_id).then(info => limitsEditor(limBox, x.task_id, info, x.turns));
      if (window.aicolabLinks) aicolabLinks.approval(item, x.task_id);
      item.append(
        button("核准執行", async () => {
          if (!confirm("核准「" + x.title + "」？核准後 Codex 和 Claude Code 會開始輪流執行。\n" + settings.textContent)) return;
          await call("r32_mcp_task_approve", {p_job: x.task_id});
          await load("已核准，任務會依序開始。", x.task_id);
        }),
        button("不核准", async () => {
          if (!confirm("不核准「" + x.title + "」？這筆任務會改成已取消，不會執行。")) return;
          const ok = await call("r32_auto_cancel", {p_job: x.task_id});
          await load(ok === true ? "已不核准，任務已取消。" : "任務狀態已變，沒有取消。請核對。", x.task_id);
        }, "ac-no"));
      box.append(item);
    }
  }

  function renderReviews(box, list, fn, actions, render) {
    box.replaceChildren();
    if (!list.length) { empty(box); box.append(sayLine()); return; }
    box.append(sayLine());
    for (const x of list) {
      const item = make("article", undefined, "ac-item");
      render(item, x);
      const reason = make("input");
      reason.placeholder = "理由（選填）";
      item.append(reason, ...actions.map(([text, action]) => button(text, async () => {
        await call(fn, {...x._id, p_action: action, p_reason: reason.value || "owner " + action});
        await load("已記錄「" + text + "」。", selected);
      }, action === "rejected" ? "ac-no" : undefined)));
      box.append(item);
    }
  }

  // ---------- 0037: Hank's review of a finished task ----------
  const LOG_ACTIONS = {accepted: "採納", rejected: "不採用", returned: "退回再跑", archived: "封存", unarchived: "取消封存"};
  function archiveButton(id, title, archived) {
    return archived
      ? button("取消封存", async () => {
          await call("r32_auto_review_archive", {p_job: id, p_archived: false});
          await load("已取消封存，任務回到清單。", id);
        })
      : button("封存", async () => {
          if (!confirm("封存「" + title + "」？\n只是從清單藏起來，資料都保留；按「顯示已封存」可以再看到，也可以取消封存。")) return;
          await call("r32_auto_review_archive", {p_job: id, p_archived: true});
          await load("已封存。按「顯示已封存」可以再看到。", id);
        }, "ac-no");
  }
  function renderReview(box, d, planned) {
    const rv = d.owner_review;
    if (!rv || typeof rv !== "object") return; // before 0037
    const archived = rv.archived === true;
    if (d.state === "review" && !rv.decision) {
      box.append(make("h4", "你的審閱"));
      const note = make("textarea");
      note.rows = 3;
      note.placeholder = "採納或不採用：寫理由。退回再跑：寫要修什麼（會存成「你的決定」，下一輪 AI 會看到）。";
      const maxMore = typeof planned === "number" ? 60 - planned : 58;
      const rounds = make("input");
      rounds.type = "number"; rounds.min = 2; rounds.max = maxMore; rounds.step = 2; rounds.value = 2;
      const roundsLabel = make("label", "退回時再跑幾輪（雙數，2～" + maxMore + "；整個任務最多 60 輪）");
      const text = () => note.value.trim();
      const acts = make("p");
      acts.append(
        button("採納結論", async () => {
          if (!text()) { say("採納要寫理由。"); return; }
          if (!confirm("採納「" + d.title + "」的結論？\n結果摘要會存成你核准的記憶，其他 AI 之後查記憶都會讀到，" +
            "同一個專案的下一個任務也會拿到。採納後不能退回或改成不採用。")) return;
          const r = await call("r32_auto_review_accept", {p_job: d.id, p_reason: text()});
          await load("已採納，結果摘要已存成記憶 " + (r && r.saved_memory_key ? r.saved_memory_key : "") + "。", d.id);
        }), " ",
        button("退回再跑", async () => {
          if (!text()) { say("退回要寫要修什麼。"); return; }
          const n = Number(rounds.value);
          if (!Number.isInteger(n) || n < 2 || n % 2 !== 0 || n > maxMore) { say("再跑的輪數要是 2～" + maxMore + " 的雙數。"); return; }
          if (!confirm("退回「" + d.title + "」再跑 " + n + " 輪？\n你寫的會存成「你的決定」，任務回到排隊，" +
            "Codex 和 Claude Code 從第 " + ((typeof planned === "number" ? planned : 0) + 1) + " 輪接著跑，會用掉今天的輪數。")) return;
          const r = await call("r32_auto_review_return", {p_job: d.id, p_note: text(), p_rounds: n});
          await load("已退回，任務排回佇列，總共 " + (r && r.turns ? r.turns : "") + " 輪。", d.id);
        }), " ",
        button("不採用", async () => {
          if (!text()) { say("不採用要寫理由。"); return; }
          if (!confirm("不採用「" + d.title + "」的結論？\n任務會標成不採用，資料都保留。")) return;
          await call("r32_auto_review_reject", {p_job: d.id, p_reason: text()});
          await load("已記錄不採用。", d.id);
        }, "ac-no"), " ",
        archiveButton(d.id, d.title, archived));
      box.append(note, roundsLabel, rounds, acts);
    } else {
      if (rv.decision) {
        box.append(make("h4", "你的審閱"),
          make("p", "你的決定：" + (DECISIONS[rv.decision] || rv.decision) + " · " + fmtTime(rv.decided_at) +
            (rv.saved_memory_key ? " · 已存成記憶 " + rv.saved_memory_key : ""), "ac-flag"),
          make("p", "理由：" + (rv.reason || "")));
      }
      if (archived || d.state === "review" || d.state === "cancelled") {
        const p = make("p");
        p.append(archiveButton(d.id, d.title, archived));
        box.append(p);
      }
    }
    const log = Array.isArray(d.review_log) ? d.review_log : [];
    if (log.length) {
      const det = make("details");
      det.append(make("summary", "審閱紀錄（" + log.length + " 筆）"));
      for (const x of log) {
        det.append(make("p", fmtTime(x.at) + " · " + (LOG_ACTIONS[x.action] || x.action) +
          (x.extra_rounds ? "（第 " + x.turns_before + " 輪之後加 " + x.extra_rounds + " 輪）" : "") +
          (x.reason ? "：" + x.reason : "")));
        if (x.prior_summary) det.append(make("small", "當時的結果摘要", "ac-muted"), make("pre", x.prior_summary));
      }
      box.append(det);
    }
  }

  async function showDetail(id, awaiting, pendingMessages) {
    selected = id;
    for (const b of $("ac-list").querySelectorAll("button")) b.classList.toggle("active", b.dataset.id === id);
    const box = $("ac-detail");
    box.replaceChildren(make("p", "讀取中…", "ac-muted"));
    let d;
    try { d = await call("r32_auto_detail", {p_job: id}); }
    catch (e) { box.replaceChildren(make("p", "讀取任務內容失敗" + failText(e))); return; }
    if (selected !== id) return;
    if (!d) { box.replaceChildren(make("p", "找不到這筆任務。")); return; }
    const row = (lastList || []).find(t => t.id === id) || (archivedList || []).find(t => t.id === id) || d;
    // the planned round count; d.turns is the list of rounds
    const planned = typeof row.turns === "number" ? row.turns : (typeof d.planned_turns === "number" ? d.planned_turns : null);
    box.replaceChildren(
      make("small", d.id + " · 專案 " + d.project + (row.created_at ? " · 建立 " + fmtTime(row.created_at) : "")),
      make("h3", d.title),
      make("p", "狀態：" + stateLabel(row, awaiting), "ac-flag"),
      sayLine());
    if (d.state === "review" && !(d.owner_review && d.owner_review.decision)) box.append(make("p",
      "AI 已跑完全部輪次。下面是 AI 的研究意見，還不是決定，請你審閱。", "ac-flag"));
    const info = await roundInfo(id);
    if (selected !== id) return;
    if (info && info.state === "hold") {
      box.append(make("p", "停住的原因：" + (info.hold_reason || "沒有記錄原因（可能是不明錯誤，整個佇列也會停）"), "ac-flag"),
        button("重跑這一輪", async () => {
          if (!confirm("讓「" + d.title + "」重跑停住的那一輪？今天的輪數會先還回來，重跑時再算。")) return;
          const ok = await call("r32_auto_retry", {p_job: id});
          await load(ok === true ? "已排回佇列。" : "任務狀態已變，沒有重試。請核對。", id);
        }));
    }
    if (info && ["queued", "hold"].includes(info.state)) {
      box.append(button("取消任務", async () => {
        if (!confirm("取消「" + d.title + "」？\n任務會改成「已取消」，不會再執行，主網頁上也不能恢復。\n" +
          "已存的每輪回覆、研究狀態和停住原因都會保留，不會刪除。")) return;
        let r;
        try { r = await call("r32_auto_task_cancel", {p_job: id}); }
        catch (e) { await load("沒有取消" + failText(e) + "。任務狀態可能剛改變（例如開始跑下一輪），請看任務目前的狀態。", id); return; }
        await load(r && r.changed === false ? "這筆任務本來就是已取消。" : "已取消任務，資料都保留。", id);
      }, "ac-no"));
    } else if (info && info.state === "running" && row.state === "hold") {
      // 0038: the list shows "hold" when the Worker's lease ran out, but the database still says running until the Worker
      // checks in again; 重跑 and 取消 only work after that, so say so instead of showing buttons that would fail.
      box.append(make("p", "Worker 沒有回報（筆電可能關了或斷線）。筆電上的 Worker 開著時，這筆會自動變成「停住了」，再按「重跑這一輪」或「取消任務」。", "ac-flag"));
    } else if (info && info.state === "running") {
      box.append(make("p", "這一輪正在跑，現在不能取消。等這一輪跑完或停住後，這裡會出現「取消任務」。", "ac-muted"));
    }
    if (info && ["queued", "running", "hold"].includes(info.state)) limitsEditor(box, id, info, planned);
    else if (info && info.limits) box.append(make("p", limitsSummary(info.limits, planned), "ac-muted"));
    if (window.aicolabLinks) aicolabLinks.task(box, d, {state: info ? info.state : d.state, paused: !!row.paused, awaiting: awaiting.has(id), next: row.next_turn, reload: t => load(t, id)});
    box.append(make("h4", "研究目標"), make("pre", d.goal));
    const inputs = make("details");
    inputs.append(make("summary", "可用資料（展開）"), make("pre", d.inputs));
    box.append(inputs);
    const turns = Array.isArray(d.turns) ? d.turns : [];
    const mi = await modelInfo(id);
    if (selected !== id) return;
    if (mi && info && ["queued", "hold"].includes(info.state) && !turns.length) {
      const st = make("p", settingsText(mi) || DEFAULT_MODELS);
      box.append(make("h4", "模型設定"), st);
      modelEditor(box, id, mi, r => { st.textContent = settingsText(r) || DEFAULT_MODELS; });
    } else if (settingsText(mi)) box.append(make("h4", "模型設定"), make("p", settingsText(mi)));
    const perTurn = {};
    for (const t of (mi && Array.isArray(mi.turns) ? mi.turns : [])) perTurn[t.seq] = t;
    const v4 = {};
    for (const t of (info && Array.isArray(info.turns) ? info.turns : [])) v4[t.seq] = t;
    if (info && info.state_now) renderState(box, id, info.state_now);
    if (d.memory) box.append(make("h4", d.owner_review && d.owner_review.decision === "accepted"
      ? "結果摘要（AI 產生，你已採納，已存成記憶）" : "結果摘要（AI 產生，未核准）"), make("pre", d.memory));
    renderReview(box, d, planned);
    box.append(make("h4", "每輪回覆（" + turns.length + " 輪）"));
    if (!turns.length) box.append(make("p", "還沒有回覆。", "ac-muted"));
    for (const t of turns) {
      box.append(make("h5", "第 " + t.seq + " 輪 · " + (ACTORS[t.actor] || t.actor)),
        make("pre", t.answer));
      renderHandoff(box, v4[t.seq]);
      const used = turnModelText(perTurn[t.seq]);
      if (used) box.append(make("small", used, "ac-muted"), make("br"));
      box.append(make("small", "證據 SHA-256 " + (t.sha || ""), "ac-muted"));
    }
    const mine = pendingMessages.filter(m => m.task_id === id);
    if (mine.length) {
      box.append(make("h4", "AI 留言（待你審核，見上方「待審討論訊息」）"));
      for (const m of mine) box.append(make("small", m.from + " · 上傳 " + fmtTime(m.created_at), "ac-muted"), make("pre", m.body));
    }
  }

  let lastList = [];
  let archivedList = [];
  let showArchived = false;
  async function load(notice, keep) {
    say("讀取中…");
    let inbox = null, list = null;
    const problems = [];
    try { inbox = await call("r32_mcp_owner_inbox"); } catch (e) { problems.push("待審項目" + failText(e)); }
    try { list = await call("r32_auto_list"); } catch (e) { problems.push("任務清單" + failText(e)); }
    await renderSettings();
    if (!loadedOnce) await renderProtocols();
    if (!loadedOnce) await renderTaskRules();
    const tasksWaiting = inbox ? inbox.tasks_awaiting_approval || [] : [];
    const memory = inbox ? inbox.memory_pending || [] : [];
    const messages = inbox ? inbox.messages_pending || [] : [];
    const awaiting = new Set(tasksWaiting.map(x => x.task_id));
    if (inbox) {
      renderApprovals(tasksWaiting);
      renderReviews($("ac-messages"), messages.map(m => ({...m, _id: {p_message: m.id}})), "r32_mcp_message_review",
        [["採納", "accepted"], ["不採納", "rejected"]], (item, m) => item.append(
          make("p", m.from + " · 任務 " + m.task_id + " · 上傳 " + fmtTime(m.created_at), "ac-muted"), make("pre", m.body),
          make("p", m.evidence ? "證據：" + m.evidence : "", "ac-muted")));
      renderReviews($("ac-memory"), memory.map(m => ({...m, _id: {p_memory: m.id}})), "r32_mcp_memory_review",
        [["核准", "approved"], ["退回", "returned"], ["拒絕", "rejected"]], (item, m) => item.append(
          make("b", m.project + " / " + m.key + " v" + m.version), make("p", m.from + " · 上傳 " + fmtTime(m.created_at), "ac-muted"),
          make("pre", m.body), make("p", "證據：" + m.evidence, "ac-muted"),
          make("p", m.rationale ? "理由：" + m.rationale : "", "ac-muted")));
    }
    lastList = Array.isArray(list) ? list : [];
    archivedList = [];
    if (showArchived) {
      try { const a = await call("r32_auto_list_archived"); archivedList = Array.isArray(a) ? a : []; }
      catch (e) { problems.push("已封存的任務" + failText(e)); }
    }
    const nav = $("ac-list");
    nav.replaceChildren();
    if (!lastList.length) nav.append(make("p", list ? "沒有 AI 任務" : "無法讀取", "ac-muted"));
    const addTask = t => {
      const b = make("button", t.title + "\n" + stateLabel(t, awaiting) + "\n" + t.project + " · " +
        Math.max(0, (t.next_turn || 1) - 1) + "/" + t.turns + " 輪" + (t.created_at ? " · 建立 " + fmtTime(t.created_at) : ""));
      b.type = "button";
      b.dataset.id = t.id;
      b.addEventListener("click", () => showDetail(t.id, awaiting, messages));
      nav.append(b);
    };
    for (const t of lastList) addTask(t);
    if (showArchived) {
      nav.append(make("p", "已封存（" + archivedList.length + " 筆）", "ac-muted"));
      for (const t of archivedList) addTask(t);
    }
    const reviewCount = lastList.filter(t => t.state === "review" && !t.owner_decision).length;
    $("ac-counts").textContent = "等你核准 " + tasksWaiting.length + " 筆 · 結果待你審閱 " + reviewCount +
      " 筆 · 待審討論訊息 " + messages.length + " 筆 · 待審記憶 " + memory.length + " 筆";
    const pick = lastList.find(t => t.id === keep) || archivedList.find(t => t.id === keep) ||
      lastList.find(t => t.state === "review" && !t.owner_decision) || lastList[0];
    if (pick) await showDetail(pick.id, awaiting, messages);
    else $("ac-detail").replaceChildren();
    say(problems.length ? "部分內容讀取失敗：" + problems.join("、") : notice || "");
    loadedOnce = true;
  }

  function clearAll() {
    selected = null; lastList = []; archivedList = [];
    for (const id of ["ac-approve", "ac-messages", "ac-memory", "ac-list", "ac-detail", "ac-settings", "ac-protocols", "ac-task-rules"]) if ($(id)) $(id).replaceChildren();
    loadedOnce = false;
    $("ac-counts").textContent = "";
    say("");
  }
  api.auth.onAuthStateChange(event => {
    if (event === "SIGNED_IN") { root.hidden = false; load().catch(() => say("讀取失敗，請重新整理。")); }
    if (event === "SIGNED_OUT") { root.hidden = true; clearAll(); }
  });
  $("ac-refresh").addEventListener("click", () => { if (!busy) load("已更新。", selected).catch(() => say("讀取失敗。")); });
  // 0037: 顯示已封存, next to the refresh button (needs 0037 in the database; deploy the SQL first)
  const archToggle = make("button", "顯示已封存");
  archToggle.type = "button";
  archToggle.id = "ac-show-archived";
  archToggle.addEventListener("click", () => {
    if (busy) return;
    showArchived = !showArchived;
    archToggle.textContent = showArchived ? "隱藏已封存" : "顯示已封存";
    load(showArchived ? "已列出已封存的任務（清單最下面）。" : "", selected).catch(() => say("讀取失敗。"));
  });
  if (typeof $("ac-refresh").after === "function") $("ac-refresh").after(" ", archToggle);
  window.__aicolabPanel = {load, get loaded() { return loadedOnce; }};
})();
