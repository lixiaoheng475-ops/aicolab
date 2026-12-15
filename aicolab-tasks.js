"use strict";
// AICOLAB panel on the main page: tasks, rounds and results that AI clients wrote through
// AICOLAB (collab_private.r32_auto_jobs), plus the owner's approvals and reviews.
// Uses only existing owner-only RPCs. AI output shown here is research opinion, not a decision.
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
  const STATES = {queued: "排隊中", running: "執行中", review: "已完成，待你審閱", hold: "停住待查",
    cancelled: "已取消", done: "已審閱完成"};
  const ACTORS = {Codex: "Codex", ClaudeCode: "Claude Code"};
  let selected = null;
  let busy = false;
  let loadedOnce = false;
  const say = text => { $("ac-msg").textContent = text || ""; };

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
  function stateLabel(t, awaiting) {
    if (awaiting.has(t.id)) return "等你核准才會開始";
    let s = STATES[t.state] || t.state;
    if (t.paused && (t.state === "queued" || t.state === "running")) s += "（已暫停）";
    return s;
  }
  function empty(box) { box.replaceChildren(make("p", "沒有", "ac-muted")); }

  function renderApprovals(list) {
    const box = $("ac-approve");
    box.replaceChildren();
    if (!list.length) return empty(box);
    for (const x of list) {
      const item = make("article", undefined, "ac-item");
      item.append(make("b", x.title),
        make("p", (x.from || "") + (x.label ? "（" + x.label + "）" : "") + " 建立 · 專案 " + x.project +
          " · " + x.turns + " 輪 · " + x.created_at, "ac-muted"),
        make("pre", x.goal));
      item.append(
        button("核准執行", async () => {
          if (!confirm("核准「" + x.title + "」？核准後 Codex 和 Claude Code 會開始輪流執行。")) return;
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
    if (!list.length) return empty(box);
    for (const x of list) {
      const item = make("article", undefined, "ac-item");
      render(item, x);
      const reason = make("input");
      reason.placeholder = "理由（選填）";
      item.append(reason, ...actions.map(([text, action]) => button(text, async () => {
        await call(fn, {...x._id, p_action: action, p_reason: reason.value || "owner " + action});
        await load("已記錄。", selected);
      }, action === "rejected" ? "ac-no" : undefined)));
      box.append(item);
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
    const row = (lastList || []).find(t => t.id === id) || d;
    box.replaceChildren(
      make("small", d.id + " · 專案 " + d.project + " · " + stateLabel(row, awaiting)),
      make("h3", d.title));
    if (d.state === "review") box.append(make("p",
      "AI 已跑完全部輪次。下面是 AI 的研究意見，還不是決定，請你審閱。", "ac-flag"));
    box.append(make("h4", "研究目標"), make("pre", d.goal));
    const inputs = make("details");
    inputs.append(make("summary", "可用資料（展開）"), make("pre", d.inputs));
    box.append(inputs);
    const turns = Array.isArray(d.turns) ? d.turns : [];
    if (d.memory) box.append(make("h4", "結果摘要（AI 產生，未核准）"), make("pre", d.memory));
    box.append(make("h4", "每輪回覆（" + turns.length + " 輪）"));
    if (!turns.length) box.append(make("p", "還沒有回覆。", "ac-muted"));
    for (const t of turns) {
      box.append(make("h5", "第 " + t.seq + " 輪 · " + (ACTORS[t.actor] || t.actor)),
        make("pre", t.answer), make("small", "證據 SHA-256 " + (t.sha || ""), "ac-muted"));
    }
    const mine = pendingMessages.filter(m => m.task_id === id);
    if (mine.length) {
      box.append(make("h4", "AI 留言（待你審核，見上方「待審討論訊息」）"));
      for (const m of mine) box.append(make("small", m.from + " · " + m.created_at, "ac-muted"), make("pre", m.body));
    }
  }

  let lastList = [];
  async function load(notice, keep) {
    say("讀取中…");
    let inbox = null, list = null;
    const problems = [];
    try { inbox = await call("r32_mcp_owner_inbox"); } catch (e) { problems.push("待審項目" + failText(e)); }
    try { list = await call("r32_auto_list"); } catch (e) { problems.push("任務清單" + failText(e)); }
    const tasksWaiting = inbox ? inbox.tasks_awaiting_approval || [] : [];
    const memory = inbox ? inbox.memory_pending || [] : [];
    const messages = inbox ? inbox.messages_pending || [] : [];
    const awaiting = new Set(tasksWaiting.map(x => x.task_id));
    if (inbox) {
      renderApprovals(tasksWaiting);
      renderReviews($("ac-messages"), messages.map(m => ({...m, _id: {p_message: m.id}})), "r32_mcp_message_review",
        [["採納", "accepted"], ["不採納", "rejected"]], (item, m) => item.append(
          make("p", m.from + " · 任務 " + m.task_id + " · " + m.created_at, "ac-muted"), make("pre", m.body),
          make("p", m.evidence ? "證據：" + m.evidence : "", "ac-muted")));
      renderReviews($("ac-memory"), memory.map(m => ({...m, _id: {p_memory: m.id}})), "r32_mcp_memory_review",
        [["核准", "approved"], ["退回", "returned"], ["拒絕", "rejected"]], (item, m) => item.append(
          make("b", m.project + " / " + m.key + " v" + m.version), make("p", m.from + " · " + m.created_at, "ac-muted"),
          make("pre", m.body), make("p", "證據：" + m.evidence, "ac-muted"),
          make("p", m.rationale ? "理由：" + m.rationale : "", "ac-muted")));
    }
    lastList = Array.isArray(list) ? list : [];
    const nav = $("ac-list");
    nav.replaceChildren();
    if (!lastList.length) nav.append(make("p", list ? "沒有 AI 任務" : "無法讀取", "ac-muted"));
    for (const t of lastList) {
      const b = make("button", t.title + "\n" + t.project + " · " + stateLabel(t, awaiting) + " · " +
        Math.max(0, (t.next_turn || 1) - 1) + "/" + t.turns + " 輪");
      b.type = "button";
      b.dataset.id = t.id;
      b.addEventListener("click", () => showDetail(t.id, awaiting, messages));
      nav.append(b);
    }
    const reviewCount = lastList.filter(t => t.state === "review").length;
    $("ac-counts").textContent = "等你核准 " + tasksWaiting.length + " 筆 · 結果待你審閱 " + reviewCount +
      " 筆 · 待審討論訊息 " + messages.length + " 筆 · 待審記憶 " + memory.length + " 筆";
    const pick = lastList.find(t => t.id === keep) || lastList.find(t => t.state === "review") || lastList[0];
    if (pick) await showDetail(pick.id, awaiting, messages);
    else $("ac-detail").replaceChildren();
    say(problems.length ? "部分內容讀取失敗：" + problems.join("、") : notice || "");
    loadedOnce = true;
  }

  function clearAll() {
    selected = null; lastList = [];
    for (const id of ["ac-approve", "ac-messages", "ac-memory", "ac-list", "ac-detail"]) $(id).replaceChildren();
    $("ac-counts").textContent = "";
    say("");
  }
  api.auth.onAuthStateChange(event => {
    if (event === "SIGNED_IN") { root.hidden = false; load().catch(() => say("讀取失敗，請重新整理。")); }
    if (event === "SIGNED_OUT") { root.hidden = true; clearAll(); }
  });
  $("ac-refresh").addEventListener("click", () => { if (!busy) load("已更新。", selected).catch(() => say("讀取失敗。")); });
  window.__aicolabPanel = {load, get loaded() { return loadedOnce; }};
})();
