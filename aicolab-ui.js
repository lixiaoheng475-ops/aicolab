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
      write: buttons("dc-wlist").filter(b => /等你看|等你同意|衝突/.test(b.textContent)).length,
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
    for (const d of all) d.open = open;
    expandLabel();
  });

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
  new MutationObserver(later).observe(main, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"]});

  tab = fromHash() || "todo";
  show(tab, true);
  window.__aicolabUI = {show, get tab() { return tab; }, counts};
})();
