"use strict";
// AICOLAB 0036 on the main page: discussions with seats and roles, role templates, Hank's interjections,
// switching to convergent mode, and GitHub write proposals (diff, 產生草稿, 同意寫入, 拒絕) with the write targets.
// Database reads and changes use owner-only RPCs. GitHub writes go only through the r32-mcp Edge Function's
// owner route with Hank's own sign-in (client.ownerWrite); the GitHub token never reaches this page.
// Every read fails soft, so before 0036 is applied the rest of the page works as before.
(() => {
  if (typeof client === "undefined" || !client) return;
  const api = client;
  const $ = id => document.getElementById(id);
  const root = $("aicolab-discuss");
  if (!root) return;
  const make = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = String(text);
    if (cls) e.className = cls;
    return e;
  };
  const PEOPLE = {Dot: "Dot（ChatGPT 常駐代理）", ChatGPT: "ChatGPT", ClaudeDuet: "Claude Duet", Claude: "Claude 網頁版", Codex: "Codex", ClaudeCode: "Claude Code"};
  const EXTERNAL = new Set(["Dot", "ChatGPT", "ClaudeDuet", "Claude"]);
  const STATES = {proposed: "AI 提議，等你核准：按「核准」或「拒絕」", checkin: "等外部 AI 報到，到齊才開始", running: "討論中",
    paused: "已暫停：按「繼續」接著討論", done: "已結束", cancelled: "已取消"};
  const MODES = {divergent: "發散", convergent: "收斂"};
  // 0038 fix: the database starts a proposal at "staged" (檔案已上傳). Every state says what it is and what Hank can do.
  const WSTATES = {staged: "檔案已上傳：按「同意寫入」就寫進 GitHub", proposed: "檔案已上傳：按「同意寫入」就寫進 GitHub",
    drafting: "正在產生草稿，約 1 分鐘", drafted: "草稿好了：按「同意寫入」就寫進 GitHub", merging: "正在寫進 GitHub，約 1 分鐘",
    merged: "已寫進 GitHub（完成）", conflict: "和目標分支衝突：按「重跑」用最新分支重做", failed: "上次失敗：按「重跑」再試",
    rejected: "已拒絕（完成）"};
  const STUCK_MS = 150000;   // the server ticket lasts 2 minutes; after that a stuck step can be run again
  const stuck = w => ["drafting", "merging"].includes(w.state) && Date.now() - Date.parse(w.updated_at) > STUCK_MS;
  const wstate = w => stuck(w) ? (w.state === "drafting" ? "產生草稿卡住了：按「重跑」" : "寫入卡住了：按「重跑」") : (WSTATES[w.state] || w.state);
  const WRITE_REPOS = ["lixiaoheng475-ops/op3", "lixiaoheng475-ops/ik_dual_arm_snatch", "lixiaoheng475-ops/ai-research-collab",
    "lixiaoheng475-ops/aicolab", "lixiaoheng475-ops/cloud_envpack"];
  let busy = false, loaded = false, selDisc = null, selWrite = null, templates = [], scope = [];
  const box = {};
  for (const k of ["msg", "new", "list", "detail", "templates", "wlist", "wdetail", "scope", "join"]) box[k] = $("dc-" + k);
  let lastSay = "";
  // The result of a button shows at the top of the page and also right above the buttons that were pressed.
  const say = t => { lastSay = t || ""; box.msg.textContent = lastSay; if (root.querySelectorAll) for (const e of root.querySelectorAll(".dc-say")) e.textContent = lastSay; };
  const sayLine = () => make("p", lastSay, "ac-flag dc-say");

  async function call(name, args) {
    const r = await api.rpc(name, args || {});
    if (r.error) throw Object.assign(new Error(name), {status: r.status});
    return r.data;
  }
  async function soft(name, args) { try { return await call(name, args); } catch (e) { return undefined; } }
  const failText = e => "（" + (e && e.message ? e.message : "操作") + " 失敗，HTTP " + (e && e.status !== undefined ? e.status : "?") + "）";
  function button(text, fn, cls) {
    const b = make("button", text, cls);
    b.type = "button";
    b.addEventListener("click", async () => {
      if (busy) return;
      busy = true; b.disabled = true;
      try { await fn(); } catch (e) { say("沒有完成" + failText(e) + "。請按「重新整理討論」核對後再決定，不要連按。"); }
      finally { busy = false; b.disabled = false; }
    });
    return b;
  }
  function field(label, el) { const l = make("label", label); l.append(el); return l; }
  function input(type, value, attrs) {
    const e = make(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") e.type = type;
    if (value !== undefined) e.value = value;
    Object.assign(e, attrs || {});
    return e;
  }
  function select(options, value) {
    const s = make("select");
    for (const [v, t] of options) { const o = make("option", t); o.value = v; s.append(o); }
    if (value !== undefined) s.value = value;
    return s;
  }
  function copyBlock(text) {
    const t = input("textarea", text, {readOnly: true, rows: Math.min(12, text.split("\n").length + 1)});
    const b = button("複製", async () => {
      try { await navigator.clipboard.writeText(text); say("已複製。"); } catch (e) { say("瀏覽器不讓我複製，請手動選取上面的文字複製。"); }
    });
    const d = make("div", null, "dc-copy"); d.append(t, b); return d;
  }
  // Taipei time on every item, e.g. 2026/12/19 01:55
  const time = s => { if (!s) return ""; const d = new Date(s); return isNaN(d) ? String(s) : d.toLocaleString("zh-TW",
    {timeZone: "Asia/Taipei", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"}).replace(/\s+/g, " "); };
  const randomKey = () => "web-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);

  // ------------------------------------------------------------ copy texts for the outside AIs
  function joinTexts(label, people) {
    const out = make("div");
    for (const p of people) {
      if (p === "Dot" || p === "ChatGPT") {
        out.append(make("h5", "給 " + PEOPLE[p] + " 的加入文字（貼給它一次）"), copyBlock(
          "請加入 AICOLAB 討論 " + label + "，你在討論裡的名字是 " + p + "。\n" +
          "第一次：呼叫 AICOLAB 的 join_discussion，discussion 填 " + label + "，participant 填 " + p + "。\n" +
          "之後每次我傳「繼續 " + label + "」給你：\n" +
          "1. 呼叫 get_my_turn（discussion " + label + "，participant " + p + "）。\n" +
          "2. 如果 status 是 your_turn：照回傳的 rules、role、interjections 寫這一輪，再呼叫 submit_turn 交回，turn 用 get_my_turn 給的數字。有 interjections 就先回答 Hank 的插話。\n" +
          "3. 如果不是 your_turn：用一句話告訴我現在輪到誰、大約多久後再叫你（retry_after_s），然後停下，不要自己一直重試。\n" +
          "不要寫 GitHub。需要存檔時只能用 stage_file 和 propose_write 提議，等 Hank 在主網頁同意。"),
          make("p", "之後輪到 " + p + " 時，傳這句給它：", "ac-muted"), copyBlock("繼續 " + label));
      } else if (p === "ClaudeDuet" || p === "Claude") {
        out.append(make("h5", "給 " + PEOPLE[p] + " 的加入文字"), copyBlock(
          "加入 AICOLAB 討論 " + label + "，你在討論裡的名字是 " + p + "。先呼叫 join_discussion（discussion " + label + "，participant " + p + "）；" +
          "之後每次我說「繼續 " + label + "」，就呼叫 get_my_turn，輪到你才寫，寫完用 submit_turn 交回；沒輪到就告訴我輪到誰，然後停下。" +
          "不要寫 GitHub，存檔只能用 propose_write 提議。"),
          make("p", "之後輪到 " + p + " 時，傳這句：", "ac-muted"), copyBlock("繼續 " + label));
      }
    }
    if (!out.children.length) out.append(make("p", "這個討論只有 Codex 和 Claude Code：筆電上的 Worker 開著就會自動輪流，不用貼任何文字。", "ac-muted"));
    return out;
  }
  function staticJoinHelp() {
    box.join.replaceChildren(
      make("p", "每輪外部 AI 只要兩次呼叫：「輪到我了嗎」（get_my_turn）和「交回這一輪」（submit_turn）。第一次要先「加入討論（報到）」（join_discussion）。"),
      make("p", "不想每次都按允許：第一次 AI 要用「輪到我了嗎」「交回這一輪」「讀討論」時，聊天畫面會跳出要不要允許。若它提供「一律允許」或類似的選項，選那個；" +
        "若沒有這個選項，就每次按允許。這三個工具只讀討論或交回發言，不會寫 GitHub。", "ac-muted"),
      make("p", "Codex 和 Claude Code 的座位不用貼文字：筆電開著、Worker 在跑，就會照順序自動發言；筆電關著時討論會停在那個座位，開機後接著跑。", "ac-muted"));
  }

  // ------------------------------------------------------------ role templates
  async function loadTemplates() {
    const t = await soft("r32_role_templates_list");
    templates = Array.isArray(t) ? t : [];
    const b = box.templates;
    b.replaceChildren();
    if (t === undefined) { b.append(make("p", "無法讀取角色範本（資料庫可能還沒更新到 0036）。", "ac-muted")); return; }
    for (const x of templates) {
      const item = make("div", null, "ac-item");
      const body = input("textarea", x.body, {rows: 4, maxLength: 2000});
      item.append(make("b", x.name + (x.builtin ? "（內建）" : x.created_by && x.created_by !== "owner" ? "（" + x.created_by + " 新增）" : "")), body,
        button("儲存修改", async () => { await call("r32_role_template_save", {p_name: x.name, p_body: body.value}); say("已儲存「" + x.name + "」。"); await loadTemplates(); }));
      if (!x.builtin) item.append(button("刪除", async () => {
        if (!confirm("刪除角色範本「" + x.name + "」？已建立的討論不受影響。")) return;
        await call("r32_role_template_delete", {p_name: x.name}); say("已刪除。"); await loadTemplates();
      }, "ac-no"));
      b.append(item);
    }
    const name = input("text", "", {maxLength: 40, placeholder: "名稱，例如：數學證明者"});
    const body = input("textarea", "", {rows: 4, maxLength: 2000, placeholder: "這個角色每一輪要做什麼"});
    b.append(make("h5", "新增角色範本"), field("名稱", name), field("角色說明", body), button("新增", async () => {
      if (!name.value.trim() || !body.value.trim()) { say("名稱和說明都要填。"); return; }
      await call("r32_role_template_save", {p_name: name.value.trim(), p_body: body.value.trim()}); say("已新增。"); await loadTemplates();
    }));
  }

  // ------------------------------------------------------------ create form
  function roleRow(kind, i) {
    const row = make("div", null, "ac-item");
    const tpl = select([["", "自訂角色"], ...templates.map(t => [t.name, "範本：" + t.name])], templates[i % Math.max(1, templates.length)]?.name || "");
    const rname = input("text", "", {maxLength: 40, placeholder: "角色名稱（用範本可留空）"});
    const rtext = input("textarea", "", {rows: 2, maxLength: 2000, placeholder: "角色說明（用範本可留空）"});
    row.append(tpl, rname, rtext);
    const out = {row, read() {
      const r = {};
      if (tpl.value) r.template = tpl.value;
      if (rname.value.trim()) r.role_name = rname.value.trim();
      if (rtext.value.trim()) r.role = rtext.value.trim();
      return r;
    }};
    if (kind === "seat") {
      const who = select(Object.entries(PEOPLE), ["Codex", "ClaudeCode", "Dot"][i % 3]);
      row.prepend(field("座位 " + (i + 1) + "：誰", who));
      out.read = (base => () => Object.assign({participant: who.value}, base()))(out.read);
    } else {
      const from = input("number", "", {min: 1, max: 200}), to = input("number", "", {min: 1, max: 200});
      row.prepend(field("從第幾輪", from), field("到第幾輪", to));
      out.read = (base => () => Object.assign({from_turn: Number(from.value), to_turn: Number(to.value)}, base()))(out.read);
    }
    return out;
  }
  function buildCreate() {
    const f = box.new;
    f.replaceChildren();
    const title = input("text", "", {maxLength: 100}), topic = input("textarea", "", {rows: 5, maxLength: 6000}),
      inputs = input("textarea", "", {rows: 3, maxLength: 6000}), project = input("text", "snatch", {maxLength: 40}),
      mode = select([["divergent", "發散（每輪要提出新方向）"], ["convergent", "收斂（整理、比較、下結論）"]]),
      turns = input("number", "12", {min: 1, max: 200}), tmin = input("number", "60", {min: 5, max: 1440}),
      act = select([["skip", "跳過這個座位，換下一位"], ["pause", "暫停整個討論，等我處理"]]),
      wmin = input("number", "20", {min: 1, max: 60});
    const seats = [], phases = [];
    const seatBox = make("div"), phaseBox = make("div");
    const addSeat = () => { const r = roleRow("seat", seats.length); seats.push(r); seatBox.append(r.row); };
    const addPhase = () => { const r = roleRow("phase", phases.length); phases.push(r); phaseBox.append(r.row); };
    addSeat(); addSeat();
    let key = randomKey();
    const refs = window.aicolabLinks ? aicolabLinks.picker() : null;
    f.append(make("h4", "開新討論"),
      field("標題", title), field("題目（要討論什麼）", topic), field("給大家的資料（可空白）", inputs),
      field("專案代號（英數字，snatch 代表舉重抓取程式；題目寫出 GitHub 儲存庫時 Codex、Claude Code 可唯讀看程式）", project),
      field("模式", mode), field("總輪數（每個座位講一次算一輪）", turns),
      refs ? refs.el : "",
      make("h5", "座位（照順序輪流；同一個 AI 可以坐好幾個座位，就是自己跟自己辯）"), seatBox,
      button("加一個座位", async () => { if (seats.length < 12) addSeat(); }),
      make("h5", "階段（可不填）：某幾輪大家都改用同一個角色"), phaseBox, button("加一個階段", async () => { if (phases.length < 10) addPhase(); }),
      make("h5", "時間"), field("外部 AI（Dot、Claude Duet 等）每輪最多等幾分鐘", tmin), field("等不到時", act),
      field("Codex、Claude Code 每輪最多幾分鐘", wmin),
      button("建立討論", async () => {
        const spec = {title: title.value.trim(), topic: topic.value.trim(), inputs: inputs.value, project: project.value.trim(), mode: mode.value,
          total_turns: Number(turns.value), turn_timeout_min: Number(tmin.value), timeout_action: act.value, worker_timeout_min: Number(wmin.value),
          seats: seats.map(s => s.read()), phases: phases.map(p => p.read()).filter(p => p.from_turn || p.to_turn), idempotency_key: key};
        if (!spec.title || !spec.topic) { say("標題和題目都要填。"); return; }
        const d = await call("r32_disc_create", {p_spec: spec});
        const bad = refs ? await refs.attach(d.id) : [];
        key = randomKey();
        f.hidden = true;
        say("已建立 " + d.discussion + "。" + (d.state === "checkin" ? "下面有要貼給外部 AI 的加入文字。" : "") + (bad.length ? "這些引用沒有加上：" + bad.join("、") + "，請在下面「引用的研究資料」再加一次。" : ""));
        await load(d.id);
      }, "dc-primary"));
  }

  // ------------------------------------------------------------ discussions
  async function loadList(keep) {
    const list = await soft("r32_disc_list");
    box.list.replaceChildren();
    if (list === undefined) { box.list.append(make("p", "無法讀取討論（資料庫可能還沒更新到 0036）。", "ac-muted")); return []; }
    if (!list.length) box.list.append(make("p", "還沒有討論。按「開新討論」開始。", "ac-muted"));
    for (const d of list) {
      const who = d.now_speaking ? "，輪到 " + (PEOPLE[d.now_speaking.participant] || d.now_speaking.participant) : "";
      const b = make("button", d.discussion + " " + d.title + "\n" + (STATES[d.state] || d.state) + " · " + MODES[d.mode] + " · 第 " +
        (d.current_turn || d.turn) + "/" + d.total_turns + " 輪" + who + (d.created_at ? "\n建立 " + time(d.created_at) : ""));
      b.type = "button"; b.dataset.id = d.id;
      b.addEventListener("click", () => { if (!busy) { say(""); showDisc(d.id).catch(e => say("讀取失敗" + failText(e))); } });
      box.list.append(b);
    }
    const pick = list.find(d => d.id === keep) || list.find(d => d.state === "running" || d.state === "checkin" || d.state === "proposed") || list[0];
    if (pick) await showDisc(pick.id); else box.detail.replaceChildren();
    return list;
  }
  async function showDisc(id) {
    selDisc = id;
    const d = await call("r32_disc_get", {p_id: id});
    const b = box.detail;
    b.replaceChildren();
    if (!d) { b.append(make("p", "找不到這個討論。", "ac-muted")); return; }
    b.append(make("h4", d.discussion + " " + d.title),
      make("p", (STATES[d.state] || d.state) + " · " + MODES[d.mode] + "模式" + (d.convergent_from ? "（第 " + d.convergent_from + " 輪起收斂）" : "") +
        " · 第 " + (d.current_turn || d.turn) + "/" + d.total_turns + " 輪 · 已發言 " + d.answered + " 輪，跳過 " + d.skipped + " 輪" +
        (d.created_at ? " · 建立 " + time(d.created_at) : "") + (d.created_by ? " · 由 " + (PEOPLE[d.created_by] || d.created_by) : ""), "ac-muted"));
    if (d.pause_reason) b.append(make("p", "暫停原因：" + d.pause_reason, "ac-flag"));
    if (d.now_speaking) {
      const p = d.now_speaking.participant;
      b.append(make("p", "現在輪到：座位 " + d.now_speaking.seat + " " + (PEOPLE[p] || p) +
        (EXTERNAL.has(p) ? (d.deadline ? "，最晚等到 " + time(d.deadline) : "") + "。請到它的聊天傳「繼續 " + d.discussion + "」。"
          : d.worker_running ? "，筆電 Worker 正在寫。" : "，等筆電 Worker（筆電開著就會自動接手）。")));
    }
    const waiting = (d.seat_roles || []).filter(s => EXTERNAL.has(s.participant) && !s.joined_at).map(s => s.participant);
    if (d.state === "checkin") b.append(make("p", "還沒報到：" + [...new Set(waiting)].map(p => PEOPLE[p] || p).join("、") + "。全部報到後才開始第 1 輪。", "ac-flag"));
    const acts = make("p");
    b.append(sayLine());
    if (d.state === "proposed") acts.append(button("核准", async () => { await call("r32_disc_approve", {p_id: d.id}); say("已核准 " + d.discussion + "。"); await load(d.id); }, "dc-primary"),
      button("拒絕", async () => {
        if (!confirm("拒絕 " + d.discussion + "？拒絕後不會開始。")) return;
        await call("r32_disc_control", {p_id: d.id, p_op: "cancel"}); say("已拒絕 " + d.discussion + "。"); await load(d.id);
      }, "ac-no"));
    if (d.state === "running" || d.state === "checkin") acts.append(button("暫停", async () => { await call("r32_disc_control", {p_id: d.id, p_op: "pause"}); await showDisc(d.id); }));
    if (d.state === "paused") acts.append(button("繼續", async () => { await call("r32_disc_control", {p_id: d.id, p_op: "resume"}); await showDisc(d.id); }));
    if ((d.state === "running" || d.state === "paused") && d.now_speaking) acts.append(button("跳過這一輪", async () => {
      if (!confirm("跳過第 " + d.current_turn + " 輪（" + (PEOPLE[d.now_speaking.participant] || "") + "）？")) return;
      await call("r32_disc_control", {p_id: d.id, p_op: "skip"}); await showDisc(d.id);
    }));
    if (["checkin", "running", "paused"].includes(d.state)) acts.append(button("取消討論", async () => {
      if (!confirm("取消 " + d.discussion + "？取消後不能再繼續。")) return;
      await call("r32_disc_control", {p_id: d.id, p_op: "cancel"}); say("已取消 " + d.discussion + "。"); await load(d.id);
    }, "ac-no"));
    b.append(acts);
    if (d.state !== "cancelled") {
      const add = input("number", d.state === "done" ? "4" : "0", {min: 0, max: 100});
      const conv = make("div", null, "ac-item");
      conv.append(make("b", d.mode === "divergent" ? "改成收斂" : "加輪數"), field("加幾輪（0 = 不加；討論已結束時至少 1）", add));
      if (d.mode === "divergent") conv.append(button("從下一輪起改成收斂", async () => {
        await call("r32_disc_set_mode", {p_id: d.id, p_mode: "convergent", p_add_turns: Number(add.value) || 0}); say("已改成收斂。"); await showDisc(d.id);
      }, "dc-primary"));
      else conv.append(button("加輪數（維持收斂）", async () => {
        await call("r32_disc_set_mode", {p_id: d.id, p_mode: "convergent", p_add_turns: Number(add.value) || 0}); await showDisc(d.id);
      }), button("改回發散", async () => {
        await call("r32_disc_set_mode", {p_id: d.id, p_mode: "divergent", p_add_turns: Number(add.value) || 0}); await showDisc(d.id);
      }));
      b.append(conv);
    }
    if (["proposed", "checkin", "running", "paused"].includes(d.state)) {
      const t = input("textarea", "", {rows: 3, maxLength: 4000, placeholder: "例如：先別管速度，確認精度不會掉"});
      b.append(make("h5", "插話（下一位發言者必須先回答）"), t, button("送出插話", async () => {
        if (!t.value.trim()) return;
        await call("r32_disc_interject", {p_id: d.id, p_text: t.value.trim()}); say("已送出，下一位發言者會先回答。"); await showDisc(d.id);
      }));
    }
    if (window.aicolabLinks) aicolabLinks.disc(b, d);
    const ext = [...new Set((d.seat_roles || []).map(s => s.participant).filter(p => EXTERNAL.has(p)))];
    const jd = make("details"); jd.append(make("summary", "要貼給外部 AI 的文字"), joinTexts(d.discussion, ext));
    if (d.state === "checkin" && ext.length) jd.open = true;
    b.append(jd);
    const seats = make("details"); seats.append(make("summary", "座位和角色"));
    for (const s of d.seat_roles || []) seats.append(make("p", "座位 " + s.seat + "：" + (PEOPLE[s.participant] || s.participant) + " — " + s.role_name + (EXTERNAL.has(s.participant) ? (s.joined_at ? "（已報到）" : "（未報到）") : "")), make("pre", s.role, "ac-muted"));
    for (const p of d.phases || []) seats.append(make("p", "第 " + p.from_turn + "–" + p.to_turn + " 輪全部改用：" + p.role_name), make("pre", p.role, "ac-muted"));
    b.append(seats, make("h5", "題目"), make("pre", d.topic));
    for (const i of d.interjections || []) b.append(make("p", "你的插話（第 " + i.before_turn + " 輪前）：" + i.text + (i.answered_turn ? " — 第 " + i.answered_turn + " 輪已回答" : " — 還沒回答"), "ac-muted"));
    b.append(make("h5", "發言"));
    if (!(d.turns || []).length) b.append(make("p", "還沒有人發言。", "ac-muted"));
    for (const t of d.turns || []) {
      const item = make("div", null, "ac-item");
      item.append(make("b", "第 " + t.turn + " 輪 · " + (PEOPLE[t.by] || t.by) + " · " + t.role_name + " · " + (MODES[t.mode] || t.mode)));
      if (t.status !== "answered") { item.append(make("p", "跳過：" + (t.skip_reason || ""), "ac-muted")); box.detail.append(item); continue; }
      if (t.interjection_reply) item.append(make("p", "回答插話：" + t.interjection_reply));
      item.append(make("p", t.summary));
      if ((t.new_directions || []).length) item.append(make("p", "新方向：" + t.new_directions.map((x, n) => "T" + t.turn + "-" + (n + 1) + " " + x).join("；"), "ac-muted"));
      if (t.most_promising) item.append(make("p", "最有希望：" + t.most_promising, "ac-muted"));
      const full = make("details"); full.append(make("summary", "全文"), make("pre", t.body)); item.append(full);
      if (window.aicolabLinks) aicolabLinks.turn(item, b, d, t);
      b.append(item);
    }
    if ((d.proposals || []).length) {
      b.append(make("h5", "這個討論提出的 GitHub 寫入"));
      for (const w of d.proposals) b.append(button(w.label + " " + w.repo + " → " + w.target_branch + "：" + wstate(w) + (w.created_at ? " · 上傳 " + time(w.created_at) : ""), async () => showWrite(w.id)));
    }
    const ev = make("details"); ev.append(make("summary", "紀錄（最新 50 筆）"));
    for (const e of d.events || []) ev.append(make("p", time(e.at) + " " + e.kind + " " + JSON.stringify(e.detail || {}), "ac-muted"));
    b.append(ev);
  }

  // ------------------------------------------------------------ GitHub write proposals and targets
  function renderScope() {
    const b = box.scope;
    b.replaceChildren(make("p", "AI 只能提議寫到下面這些分支。main、master 和預設分支永遠不能寫。你按「同意寫入」前，GitHub 不會改變。", "ac-muted"));
    const rows = scope.map(x => ({...x}));
    const list = make("div");
    const draw = () => {
      list.replaceChildren();
      if (!rows.length) list.append(make("p", "目前沒有開放任何位置，AI 不能提議寫入。", "ac-muted"));
      rows.forEach((x, i) => {
        const r = make("p", x.repo + " → " + x.branch + " ");
        r.append(button("移除", async () => { rows.splice(i, 1); draw(); }, "ac-no"));
        list.append(r);
      });
    };
    draw();
    const repo = select(WRITE_REPOS.map(r => [r, r])), branch = input("text", "", {maxLength: 200, placeholder: "分支名稱，例如 research/submission"});
    b.append(list, field("儲存庫", repo), field("分支", branch), button("加入這個位置", async () => {
      const br = branch.value.trim();
      if (!br || /^(main|master|head)$/i.test(br) || br.startsWith("aicolab/")) { say("這個分支不能開放（main、master 和 aicolab/ 開頭的都不行）。"); return; }
      if (!rows.some(x => x.repo === repo.value && x.branch === br)) rows.push({repo: repo.value, branch: br});
      branch.value = ""; draw();
    }), button("儲存寫入位置", async () => {
      const r = await call("r32_write_scope_set", {p_scope: rows});
      scope = r && Array.isArray(r.scope) ? r.scope : rows; say("已儲存寫入位置。"); renderScope();
    }, "dc-primary"));
  }
  async function loadWrites(keep) {
    const r = await soft("r32_write_list");
    box.wlist.replaceChildren();
    if (r === undefined) { box.wlist.append(make("p", "無法讀取寫入提案（資料庫可能還沒更新到 0036）。", "ac-muted")); box.scope.replaceChildren(); return; }
    scope = r.scope || [];
    renderScope();
    const ps = r.proposals || [];
    if (!ps.length) box.wlist.append(make("p", "沒有寫入提案。", "ac-muted"));
    for (const w of ps) {
      const b = make("button", w.label + " " + w.repo + " → " + w.target_branch + "\n" + wstate(w) + "\n" + w.files + " 個檔案 · 由 " + w.created_by +
        " · 上傳 " + time(w.created_at));
      b.type = "button"; b.dataset.id = w.id;
      if (w.id === keep) b.classList.add("active");
      b.addEventListener("click", () => { if (!busy) { say(""); showWrite(w.id).catch(e => say("讀取失敗" + failText(e))); } });
      box.wlist.append(b);
    }
    const pick = ps.find(w => w.id === keep) || ps.find(w => ["staged", "proposed", "drafted", "conflict", "failed"].includes(w.state) || stuck(w)) || ps[0];
    if (pick) await showWrite(pick.id); else box.wdetail.replaceChildren();
  }
  async function owner(op, id) {
    if (typeof api.ownerWrite !== "function") throw Object.assign(new Error("網頁版本太舊"), {status: 0});
    const r = await api.ownerWrite(op, id);
    if (r.status === 401) { say("登入已過期，請重新登入後再按一次。"); return null; }
    const body = r.data;
    if (!body) throw Object.assign(new Error("寫入通道"), {status: r.status});
    if (body.ok && (body.result === null || body.result === undefined)) { say("狀態剛變了（可能另一個視窗也按了），請看下面目前的狀態。"); return null; }
    if (!body.ok) {
      const c = body.error && body.error.code;
      const why = c === "NOT_CONFIGURED" ? "伺服器還沒設定 GitHub 寫入金鑰（部署步驟的 token 那一步）。" :
        c === "FORBIDDEN" ? "這個位置不准寫：" + body.error.message :
        c === "CONFLICT" && /this proposal is (drafted|conflict)/.test(body.error.message) ? "資料庫還沒更新（部署步驟第 1 步 0038），現在不能重跑。" :
        c === "CONFLICT" && /this proposal is (drafting|merging)/.test(body.error.message) ? "上一步還在處理，請等 2 分鐘再按「重跑」。" :
        c === "CONFLICT" ? "狀態已經變了：" + body.error.message + "。" : (body.error && body.error.message) || "失敗";
      say(why);
      return null;
    }
    return body.result;
  }
  // One press of 同意寫入: make the draft branch (if there is no fresh draft yet), then merge it. The diff stays on the page.
  // The server refuses a target that is not in the allowed list, and answers that like an expired sign-in; check here first.
  const allowed = w => scope.some(x => x.repo === w.repo && x.branch === w.target_branch);
  const notAllowedText = w => "「" + w.repo + " → " + w.target_branch + "」不在寫入位置清單裡。先在這頁上面「開放 AI 提議寫入的位置」加入這個分支並按「儲存寫入位置」，再按一次。";
  async function approveWrite(w) {
    if (!allowed(w)) { say(notAllowedText(w)); return; }
    const names = (w.file_list || []).map(f => f.path);
    const rebuild = w.state !== "drafted" || w.error;
    if (!confirm("把 " + w.label + " 寫進 " + w.repo + " 的 " + w.target_branch + " 分支？\n" + names.length + " 個檔案：" + names.join("、") +
      (rebuild ? "\n會先用目前的 " + w.target_branch + " 產生草稿，再直接寫入。" : "") + "\n寫入後要改回只能另外再改。")) return;
    let r = w;
    if (rebuild) {
      say(w.label + " 正在產生草稿…");
      r = await owner("draft", w.id);
      if (!r) { await loadWrites(w.id); return; }
      if (r.state !== "drafted") { say(w.label + " 沒有產生草稿：" + (r.error || r.state) + "。可以按「重跑」再試。"); await loadWrites(w.id); return; }
    }
    say(w.label + " 正在寫進 GitHub…");
    r = await owner("merge", w.id);
    if (r) say(r.state === "merged" ? w.label + " 已寫進 " + w.target_branch + "（commit " + String(r.merged_sha || "").slice(0, 7) + "）。" :
      r.state === "conflict" ? w.label + " 和 " + w.target_branch + " 衝突，沒有寫入。按「重跑」用最新分支重做。" :
      w.label + " 沒有寫入：" + (r.error || r.state) + "。按「重跑」再試。");
    await loadWrites(w.id);
  }
  async function redraft(w) {
    if (!allowed(w)) { say(notAllowedText(w)); return; }
    say(w.label + " 正在重新產生草稿…");
    const r = await owner("draft", w.id);
    if (r) say(r.state === "drafted" ? w.label + " 草稿好了，請看下面的差異，再按「同意寫入」。" : w.label + " 沒有產生草稿：" + (r.error || r.state) + "。");
    await loadWrites(w.id);
  }
  async function showWrite(id) {
    selWrite = id;
    for (const x of box.wlist.querySelectorAll("button")) x.classList.toggle("active", x.dataset.id === id);
    const w = await call("r32_write_get", {p_id: id});
    const b = box.wdetail;
    b.replaceChildren();
    if (!w) { b.append(make("p", "找不到這個提案。", "ac-muted")); return; }
    const isStuck = stuck(w);
    b.append(make("h4", w.label + "：" + w.summary),
      make("p", "狀態：" + wstate(w), "ac-flag"),
      make("p", "寫到 " + w.repo + " 的 " + w.target_branch + " · 由 " + w.created_by + " 提議" + (w.discussion ? "（" + w.discussion + "）" : "") +
        " · 上傳 " + time(w.created_at) + (w.updated_at && w.updated_at !== w.created_at ? " · 最後更新 " + time(w.updated_at) : ""), "ac-muted"));
    if (w.error && !["merged", "rejected"].includes(w.state)) b.append(make("p", "上次的問題：" + w.error, "ac-flag"));
    if (!["merged", "rejected"].includes(w.state) && !allowed(w)) b.append(make("p", notAllowedText(w), "ac-flag"));
    const files = make("details"); files.append(make("summary", "檔案（" + (w.file_list || []).length + " 個）"));
    for (const f of w.file_list || []) files.append(make("p", f.path + "（" + f.bytes + " bytes）", "ac-muted"));
    b.append(files);
    b.append(sayLine());
    const acts = make("p");
    const canApprove = ["staged", "proposed", "failed", "drafted", "conflict"].includes(w.state);
    if (canApprove) acts.append(button("同意寫入", () => approveWrite(w), "dc-primary"));
    if (["failed", "conflict"].includes(w.state) || (w.state === "drafted" && w.error)) acts.append(button("重跑", () => redraft(w)));
    if (isStuck && w.state === "drafting") acts.append(button("重跑", () => redraft(w)));
    if (isStuck && w.state === "merging") acts.append(button("重跑", async () => {
      if (!allowed(w)) { say(notAllowedText(w)); return; }
      say(w.label + " 正在重新寫入…");
      const r = await owner("merge", w.id);
      if (r) say(r.state === "merged" ? w.label + " 已寫進 " + w.target_branch + "（commit " + String(r.merged_sha || "").slice(0, 7) + "）。" :
        w.label + " 沒有寫入：" + (r.error || r.state) + "。");
      await loadWrites(w.id);
    }));
    if (canApprove) acts.append(button("拒絕", async () => {
      if (!confirm("拒絕 " + w.label + "？不會寫進 GitHub。" + (w.draft_sha ? "草稿分支會一起刪掉。" : ""))) return;
      const r = await owner("reject", w.id);
      if (r) say(w.label + " 已拒絕。");
      await loadWrites(w.id);
    }, "ac-no"));
    if (["drafting", "merging"].includes(w.state) && !isStuck) {
      acts.append(make("span", "處理中，30 秒後自動再看一次。", "ac-muted"));
      // look again by itself (once per view) so a finished or stuck step shows without pressing anything
      setTimeout(() => { if (selWrite === w.id && !busy && loaded) loadWrites(w.id).catch(() => {}); }, 30000);
    }
    b.append(acts);
    if (w.state === "merged") b.append(make("p", "已在 " + time(w.decided_at) + " 寫入，commit " + w.merged_sha + "。", "ac-muted"));
    if (w.state === "rejected" && w.decided_at) b.append(make("p", "已在 " + time(w.decided_at) + " 拒絕。", "ac-muted"));
    const diff = w.diff;
    if (diff && Array.isArray(diff.files)) {
      b.append(make("h5", (w.state === "failed" ? "上一次的草稿差異（舊）" : "差異") + "（草稿分支 " + w.draft_branch + " 對 " + w.target_branch + "）：+" +
        diff.additions + " −" + diff.deletions + (diff.total_files > diff.files.length ? "，只顯示前 " + diff.files.length + " 個檔案" : "")));
      for (const f of diff.files) {
        const d = make("details");
        d.append(make("summary", f.filename + "（" + f.status + "，+" + f.additions + " −" + f.deletions + "）"),
          make("pre", f.patch === null ? "（GitHub 沒有給文字差異，可能是二進位或太大）" : f.patch + (f.patch_truncated ? "\n…（太長，後面省略）" : "")));
        d.open = diff.files.length <= 3;
        b.append(d);
      }
    } else if (canApprove) {
      b.append(make("p", "還沒有差異。按「同意寫入」會先在 GitHub 開草稿分支 " + w.draft_branch + "，再寫進 " + w.target_branch + "。", "ac-muted"));
    }
  }

  // ------------------------------------------------------------ load and sign-in
  async function load(keepDisc) {
    staticJoinHelp();
    await loadTemplates();
    await loadList(keepDisc || selDisc);
    await loadWrites(selWrite);
    loaded = true;
  }
  function clearAll() {
    for (const k of ["new", "list", "detail", "templates", "wlist", "wdetail", "scope", "join"]) box[k].replaceChildren();
    box.new.hidden = true; selDisc = selWrite = null; loaded = false; say("");
  }
  $("dc-new-toggle").addEventListener("click", () => {
    if (busy) return;
    if (box.new.hidden) { buildCreate(); box.new.hidden = false; } else box.new.hidden = true;
  });
  $("dc-refresh").addEventListener("click", () => { if (!busy) load(selDisc).then(() => say("已更新。")).catch(e => say("讀取失敗" + failText(e))); });
  api.auth.onAuthStateChange(event => {
    if (event === "SIGNED_IN") { root.hidden = false; load().catch(e => say("讀取失敗" + failText(e))); }
    if (event === "SIGNED_OUT") { root.hidden = true; clearAll(); }
  });
  window.__aicolabDiscuss = {load, showDisc, showWrite, get loaded() { return loaded; }};
})();
