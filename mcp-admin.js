"use strict";
(() => {
  const cfg = R32_MCP_CONFIG;
  const api = liveClient({ url: cfg.url, key: cfg.key });
  const $ = (id) => document.getElementById(id);
  const ALL = ["task:read","task:create","task:update","task:pause","task:resume","task:cancel","discussion:read","discussion:write","memory:read","memory:propose","repo:read","quota:read"];
  const DEFAULT = ALL.filter((s) => s !== "task:resume" && s !== "task:cancel");
  $("env").textContent = cfg.label || "";
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const btn = (text, fn) => { const b = el("button", text); b.addEventListener("click", async () => { b.disabled = true; try { await fn(); } finally { b.disabled = false; } }); return b; };
  const say = (t) => { $("msg").textContent = t; };
  async function rpc(name, args) {
    const r = await api.rpc(name, args);
    if (r.error) { say(`${name} 失敗（HTTP ${r.status}）`); throw new Error(name); }
    return r.data;
  }
  for (const s of ALL) {
    const l = el("label"); const c = el("input"); c.type = "checkbox"; c.value = s; c.checked = DEFAULT.includes(s);
    l.append(c, " " + s + "  "); $("scopes").append(l);
  }
  const chosenScopes = () => [...$("scopes").querySelectorAll("input:checked")].map((c) => c.value);

  async function load() {
    say("讀取中…");
    const inbox = await rpc("r32_mcp_owner_inbox", {});
    const clients = await rpc("r32_mcp_clients_list", {});
    const t = $("tasks"); t.replaceChildren();
    if (!inbox.tasks_awaiting_approval.length) t.append(el("p", "沒有", "muted"));
    for (const x of inbox.tasks_awaiting_approval) {
      const d = el("div", undefined, "item");
      d.append(el("b", x.title), el("div", `${x.from}（${x.label}）建立 · 專案 ${x.project} · ${x.turns} 輪 · ${x.created_at}`, "muted"), el("pre", x.goal),
        btn("核准執行", async () => { await rpc("r32_mcp_task_approve", { p_job: x.task_id }); await load(); }),
        btn("不核准", async () => { if (confirm(`不核准「${x.title}」？這筆任務會改成已取消，不會執行。`)) { await rpc("r32_auto_cancel", { p_job: x.task_id }); await load(); } }));
      t.append(d);
    }
    // actions: [button label, p_action value]. Memory takes approved/returned/rejected; messages take accepted/rejected.
    const review = (box, list, fn, actions, render) => {
      box.replaceChildren();
      if (!list.length) box.append(el("p", "沒有", "muted"));
      for (const x of list) {
        const d = el("div", undefined, "item"); render(d, x);
        const reason = el("input"); reason.placeholder = "理由（選填）";
        d.append(reason, ...actions.map(([text, action]) =>
          btn(text, async () => { await rpc(fn, { ...x._id, p_action: action, p_reason: reason.value || "owner " + action }); await load(); })));
        box.append(d);
      }
    };
    review($("memory"), inbox.memory_pending.map((m) => ({ ...m, _id: { p_memory: m.id } })), "r32_mcp_memory_review",
      [["核准", "approved"], ["退回", "returned"], ["拒絕", "rejected"]], (d, m) =>
      d.append(el("b", `${m.project} / ${m.key} v${m.version}`), el("div", `${m.from} · ${m.created_at}`, "muted"), el("pre", m.body), el("div", "證據：" + m.evidence, "muted"), el("div", m.rationale ? "理由：" + m.rationale : "", "muted")));
    review($("messages"), inbox.messages_pending.map((m) => ({ ...m, _id: { p_message: m.id } })), "r32_mcp_message_review",
      [["採納", "accepted"], ["不採納", "rejected"]], (d, m) =>
      d.append(el("div", `${m.from} · 任務 ${m.task_id} · ${m.created_at}`, "muted"), el("pre", m.body), el("div", m.evidence ? "證據：" + m.evidence : "", "muted")));
    const c = $("clients"); c.replaceChildren();
    for (const x of clients) {
      const d = el("div", undefined, "item");
      d.append(el("b", `${x.kind} · ${x.label}`),
        el("div", `${x.auth_type === "api_key" ? "API Key " + x.key_prefix + "…" : "OAuth " + x.oauth_client_id} · 每日呼叫 ${x.daily_call_limit} · 每日建立 ${x.daily_create_limit} · 到期 ${x.expires_at ?? "無"} · 最後使用 ${x.last_used_at ?? "未使用"}`, "muted"),
        el("div", "權限：" + x.scopes.join(", "), "muted"));
      if (x.revoked_at) d.append(el("div", "已撤銷 " + x.revoked_at, "muted"));
      else d.append(btn("撤銷", async () => { if (confirm(`撤銷 ${x.label}？撤銷後立即失效。`)) { await rpc("r32_mcp_client_revoke", { p_client: x.id }); await load(); } }));
      c.append(d);
    }
    $("authfail").textContent = `最近一小時未授權連線：${inbox.auth_failures_last_hour} 次`;
    const a = $("audit"); a.replaceChildren();
    for (const x of inbox.audit_recent) a.append(el("div", `${x.at} · ${x.client} · ${x.tool} · ${x.outcome}${x.task_id ? " · " + x.task_id : ""}${x.detail ? " · " + x.detail : ""}`, "muted"));
    say("");
  }

  $("newKey").addEventListener("click", async () => {
    const label = $("label").value.trim();
    if (!label) { say("請填名稱"); return; }
    const r = await rpc("r32_mcp_key_create", { p_kind: $("kind").value, p_label: label, p_scopes: chosenScopes(), p_days: Number($("days").value) || 90 });
    const out = $("newKeyOut"); out.replaceChildren(
      el("p", "這把 Key 只顯示這一次。請直接貼到該 AI 用戶端的設定或環境變數，不要貼進任何對話。"),
      el("div", r.key, "key"));
    await load();
  });
  $("signin").addEventListener("click", async () => {
    const r = await api.auth.signInWithPassword({ email: $("email").value, password: $("password").value });
    $("password").value = "";
    if (r.error) { $("loginMsg").textContent = r.error; return; }
    $("login").hidden = true; $("app").hidden = false; await load();
  });
  $("refresh").addEventListener("click", load);
  $("signout").addEventListener("click", async () => { await api.auth.signOut(); location.reload(); });
})();
