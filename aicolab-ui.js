"use strict";
// AICOLAB main page tabs (left sidebar). This file only decides which existing block is shown; it never removes,
// renames or changes a block, button, form or what any of them does. Every block keeps its id and its place in the
// page, and the other scripts find them by id exactly as before.
//  - data-tab="todo disc ..." on a block = the tab(s) that show it. Blocks without data-tab show in every tab.
//  - The sidebar appears when the research workbench appears (that is, after sign-in) and goes away on sign-out.
//  - The chosen tab is kept in the address (#todo, #disc, #tasks, #write, #work, #settings).
//  - Numbers next to tab names are read from what the page already shows.
(() => {
  const $ = id => document.getElementById(id);
  const main = $("ui-main"), side = $("ui-side"), menu = $("ui-menu"), work = $("workbench");
  if (!main || !side || !menu || !work) return;
  const TABS = ["todo", "disc", "tasks", "write", "work", "settings"];
  const NAMES = {todo: "待辦", disc: "AI 討論", tasks: "AI 協作任務", write: "GitHub 寫入", work: "研究工作台（舊任務）", settings: "設定"};
  const mobile = () => window.matchMedia ? window.matchMedia("(max-width:740px)").matches : false;
  let tab = "todo", drawer = false;
  let collapsed = false;
  try { collapsed = localStorage.getItem("aicolab-ui-collapsed") === "1"; } catch (e) { /* storage off: start open */ }

  const fromHash = () => { const h = (location.hash || "").replace(/^#/, ""); return TABS.includes(h) ? h : null; };
  function show(name, keepHash) {
    if (!TABS.includes(name)) name = "todo";
    tab = name;
    main.setAttribute("data-ui-tab", name);
    for (const b of side.querySelectorAll(".ui-tab")) {
      const on = b.dataset.uiTab === name;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    }
    if (!keepHash && location.hash !== "#" + name) {
      if (history.replaceState) history.replaceState(null, "", "#" + name); else location.hash = name;
    }
    if (drawer) setDrawer(false);
    layout();
    counts();
  }
  function setDrawer(open) { drawer = open; layout(); }
  // Change things only when they differ, so watching the page below does not wake itself up.
  const setHidden = (e, v) => { if (e.hidden !== v) e.hidden = v; };
  const setText = (e, t) => { if (e && e.textContent !== t) e.textContent = t; };
  function layout() {
    const on = !work.hidden;              // signed in (app.js shows the workbench) → tabs on
    if (!on) {
      main.classList.remove("ui-on"); main.removeAttribute("data-ui-tab");
      setHidden(side, true); setHidden(menu, true); side.classList.remove("ui-drawer"); return;
    }
    if (!main.hasAttribute("data-ui-tab")) main.setAttribute("data-ui-tab", tab);
    if (mobile()) {
      main.classList.remove("ui-on");
      setHidden(side, !drawer); side.classList.toggle("ui-drawer", drawer);
      setHidden(menu, drawer);
    } else {
      drawer = false; side.classList.remove("ui-drawer");
      setHidden(side, collapsed); setHidden(menu, !collapsed);
      main.classList.toggle("ui-on", !collapsed);
    }
    menu.setAttribute("aria-expanded", String(!side.hidden));
    setText($("ui-collapse"), mobile() ? "× 關閉" : "‹ 收起");
  }

  // ---- numbers next to tab names, read from what the page shows
  const num = (text, label) => { const m = new RegExp(label + "\\s*(\\d+)").exec(text || ""); return m ? Number(m[1]) : 0; };
  const buttons = id => $(id) ? [...$(id).querySelectorAll("button")] : [];
  const visible = id => !!$(id) && !$(id).hidden;
  function counts() {
    const ac = $("ac-counts") ? $("ac-counts").textContent : "";
    const inbox = buttons("inbox").filter(b => b.textContent.includes("· 待核准 ·")).length;
    const follow = visible("follow") ? 1 : 0;
    const n = {
      todo: num(ac, "等你核准") + num(ac, "待審討論訊息") + num(ac, "待審記憶") + inbox + follow,
      disc: buttons("dc-list").filter(b => /討論中|等外部 AI 報到|AI 提議，等你核准/.test(b.textContent)).length,
      tasks: num(ac, "結果待你審閱"),
      write: buttons("dc-wlist").filter(b => /按「同意寫入」|按「重跑」/.test(b.textContent)).length,
    };
    let total = 0;
    for (const k of Object.keys(n)) {
      const badge = $("ui-badge-" + k);
      if (!badge) continue;
      const v = n[k];
      if (k === "todo") total = v;
      const text = v > 0 ? String(v) : "";
      if (badge.textContent !== text) badge.textContent = text;
      if (badge.hidden !== !(v > 0)) badge.hidden = !(v > 0);
      const tabButton = badge.parentElement;
      if (tabButton) tabButton.setAttribute("aria-label", NAMES[k] + (v > 0 ? "，" + v + " 件" : ""));
    }
    const label = "☰ 分頁 · " + NAMES[tab] + (total > 0 && tab !== "todo" ? "（待辦 " + total + "）" : "");
    if (menu.textContent !== label) menu.textContent = label;
    const hint = $("ui-follow-hint");
    if (hint) setHidden(hint, !follow);
    // 0038: the 待辦 tab also says when GitHub write proposals wait for Hank (they are listed in the GitHub 寫入 tab)
    const wh = $("ui-write-hint");
    if (wh) { setHidden(wh, !(n.write > 0)); setText($("ui-write-hint-text"), n.write + " 筆 GitHub 寫入提案等你按「同意寫入」或「重跑」"); }
    expandLabel();
  }

  // ---- 全部展開 / 全部收合 the full text of every turn in the open discussion
  const turnDetails = () => $("dc-detail") ? [...$("dc-detail").querySelectorAll(".ac-item > details")] : [];
  function expandLabel() {
    const b = $("ui-expand-all"); if (!b) return;
    const all = turnDetails();
    const text = all.length && all.every(d => d.open) ? "全部收合發言全文" : "全部展開發言全文";
    if (b.textContent !== text) b.textContent = text;
    if (b.disabled !== !all.length) b.disabled = !all.length;
  }
  $("ui-expand-all").addEventListener("click", () => {
    const all = turnDetails(), open = !all.every(d => d.open);
    if (open) setAll("disc", false);           // full text of a folded round would not show, so open the rounds too
    for (const d of all) d.open = open;
    expandLabel();
  });

  // ---- every round folds to one line and opens again (click its title line, or Enter / Space on it)
  //  Only attributes are set (data-ui-*, tabindex, role, aria-expanded); no text or element is added, moved or removed.
  //  By default the newest round is open and the older ones are folded; a round you open or fold stays that way
  //  while the page is open, also when the list is redrawn.
  const folds = new Map();
  const ROUND = /^第 \d+ 輪 · /;
  const clip = (t, n) => { t = (t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
  const kids = e => e ? [...e.children] : [];
  function rounds(key) {
    const out = [];
    if (key === "disc") {               // AI 討論: one .ac-item per turn, its first line is the title
      const root = $("dc-detail"), h4 = root && root.querySelector("h4"), ctx = h4 ? h4.textContent : "";
      for (const item of kids(root)) {
        const h = item.firstElementChild;
        if (!item.classList.contains("ac-item") || !h || h.tagName !== "B" || !ROUND.test(h.textContent)) continue;
        const body = kids(item).slice(1), sum = body.find(e => e.tagName === "P" && !e.textContent.startsWith("回答插話："));
        out.push({head: h, body, peek: sum ? sum.textContent : "", id: "disc|" + ctx + "|" + h.textContent});
      }
    } else if (key === "tasks") {      // AI 協作任務: under 每輪回覆, each 第 N 輪 title and what follows it
      const root = $("ac-detail"), ctx = root && root.firstElementChild ? root.firstElementChild.textContent.split(" · ")[0] : "";   // the task id
      let on = false, cur = null;
      for (const e of kids(root)) {
        if (e.tagName === "H4") { on = e.textContent.startsWith("每輪回覆"); cur = null; continue; }
        if (!on) continue;
        if (e.tagName === "H5" && ROUND.test(e.textContent)) { cur = {head: e, body: [], peek: "", id: "tasks|" + ctx + "|" + e.textContent}; out.push(cur); continue; }
        if (cur) { cur.body.push(e); if (!cur.peek && e.tagName === "PRE") cur.peek = e.textContent; }
      }
    } else if (key === "work") {       // 研究工作台: the stopped discussion's rounds, then the thread's messages
      const t = $("title"), a = $("topics") && $("topics").querySelector(".active");
      const ctx = (t ? t.textContent : "") + "|" + (a ? a.textContent.split(" · ")[0] : "");
      for (const e of kids($("report"))) {
        const n = e.nextElementSibling;
        if (e.tagName === "SMALL" && ROUND.test(e.textContent) && n && n.tagName === "PRE")
          out.push({head: e, body: [n], peek: n.textContent, id: "work|" + ctx + "|" + e.textContent});
      }
      kids($("discussion")).forEach((e, i) => {
        if (e.tagName === "PRE") out.push({head: e, body: [], self: true, id: "msg|" + ctx + "|" + i + "|" + clip(e.textContent, 40)});
      });
    }
    return out;
  }
  const attr = (e, k, v) => { if (v === null) { if (e.hasAttribute(k)) e.removeAttribute(k); } else if (e.getAttribute(k) !== v) e.setAttribute(k, v); };
  function setFold(r, folded) {
    const h = r.head;
    attr(h, "data-ui-fold-h", ""); attr(h, "tabindex", "0"); attr(h, "role", "button");
    attr(h, "aria-expanded", String(!folded));
    attr(h, "title", folded ? "按一下展開這一輪" : "按一下收起這一輪");
    if (r.self) attr(h, "data-ui-clamp", folded ? "" : null);
    else attr(h, "data-ui-peek", folded && r.peek ? clip(r.peek, 60) : null);
    for (const b of r.body) attr(b, "data-ui-hide", folded ? "" : null);
  }
  const KEYS = ["disc", "tasks", "work"];
  function foldAll() {
    for (const key of KEYS) {
      const rs = rounds(key);
      // the work tab has two lists (rounds, messages): the newest of each stays open
      rs.forEach((r, i) => {
        const last = !rs.slice(i + 1).some(x => !!x.self === !!r.self);
        setFold(r, folds.has(r.id) ? folds.get(r.id) : !last);
      });
      const close = $("ui-fold-" + key + "-close"), open = $("ui-fold-" + key + "-open");
      if (close && close.disabled !== !rs.length) close.disabled = !rs.length;
      if (open && open.disabled !== !rs.length) open.disabled = !rs.length;
    }
  }
  function setAll(key, folded) { for (const r of rounds(key)) { folds.set(r.id, folded); setFold(r, folded); } }
  function toggle(h) {
    for (const key of KEYS) for (const r of rounds(key)) if (r.head === h) {
      const folded = h.getAttribute("aria-expanded") === "true";
      folds.set(r.id, folded); setFold(r, folded); return;
    }
  }
  main.addEventListener("click", ev => {
    const h = ev.target.closest ? ev.target.closest("[data-ui-fold-h]") : null;
    if (!h || !main.contains(h)) return;
    if (ev.target.closest("a,button,input,textarea,select,summary")) return;
    const sel = window.getSelection ? String(window.getSelection()) : "";
    if (sel && h.getAttribute("aria-expanded") === "true") return;      // selecting text in an open round does not fold it
    toggle(h);
  });
  main.addEventListener("keydown", ev => {
    const h = ev.target;
    if (!h || !h.hasAttribute || !h.hasAttribute("data-ui-fold-h") || (ev.key !== "Enter" && ev.key !== " ")) return;
    ev.preventDefault(); toggle(h);
  });
  for (const key of KEYS) {
    const close = $("ui-fold-" + key + "-close"), open = $("ui-fold-" + key + "-open");
    if (close) close.addEventListener("click", () => setAll(key, true));
    if (open) open.addEventListener("click", () => setAll(key, false));
  }

  // ---- a discussion's "這個討論提出的 GitHub 寫入" buttons open the write in the GitHub 寫入 tab
  if ($("dc-detail")) $("dc-detail").addEventListener("click", ev => {
    let b = ev.target;
    while (b && b !== ev.currentTarget && b.tagName !== "BUTTON") b = b.parentElement;
    if (!b || b === ev.currentTarget || b.parentElement !== ev.currentTarget) return;
    for (let p = b.previousElementSibling; p; p = p.previousElementSibling) {
      if (p.tagName === "H5") { if (p.textContent === "這個討論提出的 GitHub 寫入") show("write"); return; }
      if (p.tagName !== "BUTTON") return;
    }
  });

  for (const b of side.querySelectorAll(".ui-tab")) b.addEventListener("click", () => show(b.dataset.uiTab));
  if ($("ui-write-go")) $("ui-write-go").addEventListener("click", () => show("write"));
  $("ui-follow-go").addEventListener("click", () => {
    show("work");
    const f = $("follow"); if (f && f.scrollIntoView) f.scrollIntoView({block: "start"});
  });
  $("ui-collapse").addEventListener("click", () => {
    if (mobile()) { setDrawer(false); return; }
    collapsed = true; try { localStorage.setItem("aicolab-ui-collapsed", "1"); } catch (e) { /* ignore */ }
    layout();
  });
  menu.addEventListener("click", () => {
    if (mobile()) { setDrawer(!drawer); return; }
    collapsed = false; try { localStorage.setItem("aicolab-ui-collapsed", "0"); } catch (e) { /* ignore */ }
    layout();
  });
  window.addEventListener("hashchange", () => { const h = fromHash(); if (h && h !== tab) show(h, true); });
  if (window.matchMedia) {
    const mq = window.matchMedia("(max-width:740px)");
    if (mq.addEventListener) mq.addEventListener("change", () => { drawer = false; layout(); });
  }

  // Watch the page: sign-in / sign-out (the workbench's hidden flag) and new content for the numbers.
  let queued = false;
  const later = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; layout(); counts(); }, 60); };
  new MutationObserver(() => { foldAll(); later(); }).observe(main, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"]});

  tab = fromHash() || "todo";
  show(tab, true);
  foldAll();
  window.__aicolabUI = {show, get tab() { return tab; }, counts, foldAll};
})();
