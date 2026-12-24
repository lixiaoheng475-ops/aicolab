"use strict";
// AICOLAB 0040 on the main page: 引用的研究資料 (references between discussions and tasks), attachments, Hank's decisions on a
// discussion turn, and 暫停 / 恢復 of one task. aicolab-tasks.js and aicolab-discuss.js call the functions in window.aicolabLinks.
// Uses only owner-only RPCs. Every read fails soft: before 0040 is applied this shows one line and the page works as before.
(() => {
  if (typeof client === "undefined" || !client) return;
  const api = client;
  const make = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = String(text); if (cls) e.className = cls; return e; };
  const PEOPLE = {Dot: "Dot", ChatGPT: "ChatGPT", ClaudeDuet: "Claude Duet", Claude: "Claude 網頁版", Codex: "Codex", ClaudeCode: "Claude Code"};
  const DSTATE = {proposed: "等核准", checkin: "等報到", running: "進行中", paused: "暫停", done: "已結束", cancelled: "已取消", queued: "排隊中", review: "跑完了", hold: "停住"};
  const OLD = "資料庫還沒更新（0040），引用功能還不能用。";
  const time = s => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleString("zh-TW", {timeZone: "Asia/Taipei", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"}).replace(/\s+/g, " "); };
  let busy = false;
  async function call(name, args) {
    const r = await api.rpc(name, args || {});
    if (r.error) throw Object.assign(new Error(name), {status: r.status});
    return r.data;
  }
  const why = e => e && e.status === 404 ? OLD : e && e.status === 0 ? "連不上網路，沒有完成。請再按一次。" : "沒有完成（" + (e && e.message) + "，HTTP " + (e && e.status) + "）。請重新整理後核對。";
  function button(text, fn, say, cls) {
    const b = make("button", text, cls); b.type = "button";
    b.addEventListener("click", async () => {
      if (busy) return;
      busy = true; b.disabled = true;
      try { await fn(); } catch (e) { say(why(e)); } finally { busy = false; b.disabled = false; }
    });
    return b;
  }
  const size = n => n >= 1000000 ? (n / 1000000).toFixed(1) + " MB" : n >= 1000 ? Math.round(n / 1000) + " KB" : n + " B";

  function fileRow(f, say) {
    const p = make("div");
    p.append(make("p", "第 " + f.turn + " 輪 · " + f.name + " · " + size(f.bytes) + " · 由 " + f.by + (f.note ? " · " + f.note : "")));
    const get = async () => { const x = await call("r32_file_get", {p_file: f.file_id}); return x && {x, bytes: Uint8Array.from(atob(x.base64.replace(/\s/g, "")), c => c.charCodeAt(0))}; };
    const isText = !/^image\/(png|jpeg|webp)$/.test(f.mime);
    const acts = make("p");
    if (isText) acts.append(button("看內容", async () => {
      if (p.querySelector("pre")) { p.querySelector("pre").remove(); return; }
      const g = await get(); if (g) p.append(make("pre", new TextDecoder().decode(g.bytes)));
    }, say), " ");
    acts.append(button("下載", async () => {
      const g = await get(); if (!g) return;
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([g.bytes], {type: "application/octet-stream"})); a.download = f.name;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }, say));
    p.append(acts);
    return p;
  }

  // The block 「引用的研究資料」 of one task or discussion. Returns the element at once and fills it when the data arrives.
  function section(kind, id, opts) {
    const o = opts || {}; const box = make("div", null, "al-links");
    const line = make("p", "", "ac-flag"); const say = t => { line.textContent = t || ""; };
    const body = make("div", "");
    box.append(make("h4", "引用的研究資料"), line, body);
    const draw = (d, choices) => {
      body.replaceChildren();
      const src = d.sources || [];
      if (!src.length) body.append(make("p", "沒有引用。加入後，這個" + (kind === "task" ? "任務" : "討論") + "的 AI 從下一輪起可以讀到來源的每一輪全文。", "ac-muted"));
      for (const s of src) {
        const row = make("div", null, "ac-item");
        row.append(make("b", s.source + " " + s.title), make("p", (DSTATE[s.state] || s.state) + " · " + s.turns_done + " 輪 · " + Number(s.chars).toLocaleString() + " 字 · 附件 " + s.files +
          " · 你的決定 " + s.owner_decisions + " 項 · 從第 " + s.first_turn + " 輪起可讀 · 由 " + s.added_by + " 加入", "ac-muted"));
        if (!o.closed) row.append(button("移除引用", async () => {
          if (!confirm("移除「" + s.source + "」？\n之後的輪次就讀不到它；" + s.source + " 本身不會改變，也可以再加回來。")) return;
          await call("r32_link_remove", {p_link: s.link_id}); say("已移除 " + s.source + "。"); await load(true);
        }, say, "ac-no"));
        body.append(row);
      }
      if (!o.closed) {
        const have = new Set(src.map(s => s.source)); const known = new Map((choices || []).map(c => [c.ref, c]));
        const missing = [...new Set(src.flatMap(s => s.also_mentions || []))].filter(x => !have.has(x) && known.has(x));
        const add = async ref => { draw(await call("r32_link_add", {p_kind: kind, p_id: id, p_ref: ref}), choices); say("已加入引用。下一輪開始可以讀到。"); };
        for (const m of missing) {
          const p = make("p", "上面的資料有提到 " + m + "「" + known.get(m).title + "」，但沒有引用，AI 讀不到。", "ac-muted");
          p.append(" ", button("加入 " + m, () => add(m), say)); body.append(p);
        }
        const opt = (choices || []).filter(c => c.ref !== id && !src.some(s => s.source === c.ref || s.id === c.ref) && c.ref !== o.label);
        if (opt.length) {
          const sel = make("select");
          for (const [v, t] of [["", "選一個討論或任務"], ...opt.map(c => [c.ref, (c.kind === "task" ? "任務 T-" + c.ref.slice(0, 8) : c.ref) + " " + c.title])]) { const e = make("option", t); e.value = v; sel.append(e); }
          const l = make("label", "加入引用"); l.append(sel);
          body.append(l, button("加入", async () => { if (!sel.value) { say("先選一個討論或任務。"); return; } await add(sel.value); }, say));
        }
      }
      if ((d.used_by || []).length) body.append(make("p", "引用這份資料的有：" + d.used_by.map(u => u.label + " " + u.title).join("、"), "ac-muted"));
      if (kind === "discussion") {
        const dec = (d.owner && d.owner.decisions) || [];
        body.append(make("h5", "你的決定（" + dec.length + "）"));
        if (!dec.length) body.append(make("p", "還沒有。到下面某一輪按「採納為決定」，AI 才會把它當成你的決定；其他內容都算 AI 未核准的意見。", "ac-muted"));
        for (const x of dec) {
          const p = make("p", (x.source_turn ? "第 " + x.source_turn + " 輪：" : "") + x.text + "（" + time(x.at) + "）");
          p.append(" ", button("撤銷", async () => { if (!confirm("撤銷這個決定？\n" + x.text)) return; await call("r32_decision_revoke", {p_decision: x.id}); say("已撤銷。"); await load(true); }, say, "ac-no"));
          body.append(p);
        }
      }
      const files = d.files || [];
      if (files.length) {
        const det = make("details"); det.append(make("summary", "附件（" + files.length + " 個）")); for (const f of files) det.append(fileRow(f, say)); body.append(det);
      }
      const items = d.items || [];
      if (items.length) {
        const det = make("details"); det.append(make("summary", "AI 記下的已排除方案和未解問題（" + items.length + " 項）"));
        for (const [k, t] of [["excluded", "已排除"], ["open", "未解問題"]]) for (const i of items.filter(i => i.kind === k)) det.append(make("p", t + " · 第 " + i.turn + " 輪：" + i.text));
        body.append(det);
      }
    };
    const load = async keep => {
      try {
        const [d, c] = await Promise.all([call("r32_links_get", {p_kind: kind, p_id: id}), o.closed ? [] : call("r32_links_choices")]);
        draw(d, c); if (!keep) say("");
      } catch (e) { body.replaceChildren(make("p", e.status === 404 ? OLD : "讀取引用失敗（HTTP " + e.status + "）。", "ac-muted")); }
    };
    box.reload = load; load();
    return box;
  }

  window.aicolabLinks = {
    // AI 協作任務 > a task's details. x: {state, paused, awaiting, next, reload}
    task(box, d, x) {
      if (x.state && ["queued", "running", "hold"].includes(x.state) && !x.awaiting) {
        const line = make("p", "", "ac-flag"); const say = t => { line.textContent = t || ""; };
        box.append(button(x.paused ? "恢復任務" : "暫停任務", async () => {
          if (x.paused && !confirm("恢復「" + d.title + "」？\n會從第 " + x.next + " 輪接著跑，前面的輪次不會重做。")) return;
          await call("r32_auto_task_pause", {p_job: d.id, p_paused: !x.paused});
          await x.reload(x.paused ? "已恢復，會從第 " + x.next + " 輪接著跑。" : "已暫停。正在跑的那一輪會跑完，之後不再開始新的一輪。");
        }, say, x.paused ? "dc-primary" : undefined), line);
      }
      box.append(section("task", d.id, {closed: x.state === "cancelled" || d.state === "cancelled"}));
    },
    // 待辦 > a task that waits for approval
    approval(box, id) { box.append(section("task", id)); },
    // AI 討論 > a discussion's details
    disc(box, d) { const s = section("discussion", d.id, {label: d.discussion, closed: d.state === "cancelled"}); box.append(s); box.linksSection = s; },
    turn(item, box, d, t) {
      const line = make("p", "", "ac-flag"); const say = x => { line.textContent = x || ""; };
      const det = make("details"); const text = make("textarea"); text.rows = 3; text.maxLength = 2000; text.value = t.most_promising || "";
      text.placeholder = "寫下你採納的內容，例如：採用 B*，每步 2 mm";
      det.append(make("summary", "採納為決定"), make("p", "可以只寫你同意的部分。存了之後，引用這個討論的 AI 會把它當成你的決定。", "ac-muted"), text,
        button("存成我的決定", async () => {
          if (!text.value.trim()) { say("先寫內容。"); return; }
          await call("r32_decision_add", {p_disc: d.id, p_turn: t.turn, p_text: text.value.trim()});
          det.open = false; say("已存成你的決定。"); if (box.linksSection) await box.linksSection.reload(true);
        }, say));
      item.append(det, line);
    },
    // 開新討論: choose references before it is made; attach(id) adds them
    picker() {
      const el = make("div", null, "al-links"); const picked = new Set();
      el.append(make("h5", "引用的研究資料（可不選）"));
      call("r32_links_choices").then(c => {
        if (!c.length) { el.append(make("p", "還沒有可以引用的討論或任務。", "ac-muted")); return; }
        const det = make("details"); det.append(make("summary", "選擇討論或任務（最多 10 個）"));
        for (const x of c) {
          const l = make("label", " " + (x.kind === "task" ? "任務 T-" + x.ref.slice(0, 8) : x.ref) + " " + x.title); const i = make("input"); i.type = "checkbox";
          i.addEventListener("change", () => { if (i.checked && picked.size >= 10) { i.checked = false; return; } if (i.checked) picked.add(x.ref); else picked.delete(x.ref); });
          l.prepend(i); det.append(l);
        }
        el.append(det);
      }).catch(e => el.append(make("p", e.status === 404 ? OLD : "讀不到清單。", "ac-muted")));
      return {el, async attach(id) {
        const bad = [];
        for (const r of picked) { try { await call("r32_link_add", {p_kind: "discussion", p_id: id, p_ref: r}); } catch (e) { bad.push(r); } }
        return bad;
      }};
    }
  };
})();
