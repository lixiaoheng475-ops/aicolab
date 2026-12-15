"use strict";
// Consent page for the Supabase Auth OAuth 2.1 server (Authorization Path). It links the OAuth client to a
// scoped R32 MCP client row (r32_mcp_oauth_grant) before approving, so tokens for unregistered clients do nothing.
(() => {
  const cfg = R32_MCP_CONFIG;
  const $ = (id) => document.getElementById(id);
  const ALL = ["task:read","task:create","task:update","task:pause","task:resume","task:cancel","discussion:read","discussion:write","memory:read","memory:propose","repo:read","quota:read"];
  const DEFAULT = ALL.filter((s) => s !== "task:resume" && s !== "task:cancel");
  const authId = new URLSearchParams(location.search).get("authorization_id") ?? "";
  let token = null, details = null;
  $("env").textContent = cfg.label || "";
  async function call(path, method = "GET", body) {
    const h = { apikey: cfg.key, Accept: "application/json", Authorization: "Bearer " + token };
    if (body !== undefined) h["Content-Type"] = "application/json";
    const r = await fetch(cfg.url + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), credentials: "omit", cache: "no-store", redirect: "error" });
    const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { /* ignore */ }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return d;
  }
  function go(url, base) {
    // Only follow a redirect to the client's registered redirect URI.
    if (typeof url !== "string" || (base && !url.startsWith(base))) { $("msg").textContent = "回傳網址不符，已停止。"; return; }
    location.assign(url);
  }
  for (const s of ALL) {
    const l = document.createElement("label"); const c = document.createElement("input");
    c.type = "checkbox"; c.value = s; c.checked = DEFAULT.includes(s); l.append(c, " " + s + "  "); $("scopes").append(l);
  }
  if (!/^[0-9A-Za-z_-]{8,128}$/.test(authId)) { $("loginMsg").textContent = "缺少或無效的 authorization_id。"; $("signin").disabled = true; }
  $("signin").addEventListener("click", async () => {
    const r = await fetch(cfg.url + "/auth/v1/token?grant_type=password", { method: "POST", headers: { apikey: cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("email").value, password: $("password").value }), credentials: "omit", cache: "no-store" });
    $("password").value = "";
    const s = r.ok ? await r.json() : null;
    if (!s?.access_token) { $("loginMsg").textContent = "登入失敗。"; return; }
    token = s.access_token;
    try { details = await call("/auth/v1/oauth/authorizations/" + encodeURIComponent(authId)); }
    catch (e) { $("loginMsg").textContent = "讀不到這個授權請求（" + e.message + "）。"; return; }
    if (details?.redirect_url && !details.authorization_id) { go(details.redirect_url); return; } // already consented
    $("client").textContent = `${(details.client?.client_name ?? details.client?.name) ?? "(未命名)"}  [${(details.client?.client_id ?? details.client?.id)}]`;
    $("redirect").textContent = details.redirect_uri;
    $("login").hidden = true; $("consent").hidden = false;
  });
  $("approve").addEventListener("click", async () => {
    $("approve").disabled = true;
    try {
      const scopes = [...$("scopes").querySelectorAll("input:checked")].map((c) => c.value);
      const label = $("label").value.trim() || (details.client?.client_name ?? details.client?.name) || $("kind").value;
      const rr = await fetch(cfg.url + "/rest/v1/rpc/r32_mcp_oauth_grant", { method: "POST",
        headers: { apikey: cfg.key, Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ p_oauth_client_id: (details.client?.client_id ?? details.client?.id), p_kind: $("kind").value, p_label: label, p_scopes: scopes }), credentials: "omit", cache: "no-store" });
      if (!rr.ok) throw new Error("登記失敗 HTTP " + rr.status);
      const d = await call("/auth/v1/oauth/authorizations/" + encodeURIComponent(authId) + "/consent", "POST", { action: "approve" });
      go(d?.redirect_url, details.redirect_uri);
    } catch (e) { $("msg").textContent = e.message; $("approve").disabled = false; }
  });
  $("deny").addEventListener("click", async () => {
    try { const d = await call("/auth/v1/oauth/authorizations/" + encodeURIComponent(authId) + "/consent", "POST", { action: "deny" }); go(d?.redirect_url, details.redirect_uri); }
    catch (e) { $("msg").textContent = e.message; }
  });
})();
