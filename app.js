"use strict";
const el = id => document.getElementById(id);
const node = (tag, text) => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
// Leave null in distributed offline assets. Only a reviewed build supplies a client.
const client = liveClient(R32_CONFIG);
let current, proposal, topicId;
const cloudAttempted = new Set();
function offline() {
  const data = preview();
  data.jobs[0].submission = data.submissions[0];
  return data;
}
let model = client ? ownerWorkspace(client, clearView) : offline();

function showReturn(job) {
  const row = job?.release;
  const allowed = row && row.state === null && !model.locked;
  el("release").hidden = !row;
  el("destination").textContent = row ?
    `儲存庫 ${row.repository} · Issue #${row.number} · 第 ${row.attempt} 次 · 成果 ${row.event}` : "";
  el("outgoing").textContent = row ? row.body : "";
  const labels = {READY:"已授權，等待橋梁領取", SENDING:"橋梁已領取，尚待確認",
    UNKNOWN:"回寫結果不明，請人工核對，禁止重送", SENT:"已記錄留言 ID " + row?.comment};
  el("receipt").textContent = row ? labels[row.state] ?? "尚未授權。請核對目的地、全文及敏感資料。" : "";
  el("authorize").hidden = !allowed;
  el("authorize").onclick = allowed ? () => perform(() => model.authorizeReturn(job, row)) : null;
}

function showReviews(job) {
  const panel = el("reviews");
  panel.replaceChildren();
  panel.hidden = !job?.reviews?.length;
  if (panel.hidden) return;
  const verdicts = {agree:"同意", disagree:"不同意", inconclusive:"證據不足"};
  panel.append(node("h3", "交叉審查意見（仍需人工審核）"));
  for (const review of job.reviews) {
    const {item, reports} = review;
    const label = item.attempt === job.attempt ? "本次成果" : "歷史成果，意見不適用於本次";
    panel.append(node("h4", label + " · 第 " + item.attempt + " 次 · 事件 " + item.event),
      node("pre", review.body),
      node("p", review.executor + " · " + review.id + " · " + states[review.state]));
    for (const {report, output} of reports) {
      panel.append(node("h4", verdicts[report.verdict] + " · 審查第 " + output.attempt +
        " 次 · 事件 " + output.event + (output.attempt === review.attempt ? "" : "（歷史意見）")),
        node("pre", ["來源　" + report.source, "測試　" + report.tests, "觀察　" + report.observed,
          "限制　" + report.limitations, "意見　" + report.opinion].join("\n")));
    }
    if (!reports.length || reports.at(-1).output.attempt !== review.attempt)
      panel.append(node("p", "本次審查尚無報告"));
  }
}

function leaseLabel(job) {
  if (job.state === "cancel_requested") return "停止待證，尚未確認程序退出";
  if (job.state === "unknown") return "失聯待查，禁止盲目重派";
  if (job.state !== "running") return "";
  const snapshot = job.observation;
  if (!snapshot) return "無租約觀測資料";
  // Fixed-width UTC strings retain PostgreSQL microseconds at the boundary.
  return snapshot.until > snapshot.sampled ? "取樣時租約有效" : "租約逾期待查";
}

function showLease(job) {
  const snapshot = job?.observation;
  const lines = [];
  if (job) {
    lines.push(leaseLabel(job) || "此狀態無執行中租約");
    if (job.state === "cancelled") {
      if (job.control?.digest) lines.push("中央已記錄停止報告 SHA-256，仍須獨立核對原件。", job.control.digest);
      else if (job.control?.kind === "cancelled") lines.push("排隊時撤銷，本次未領取。");
      else lines.push("沒有可核對的停止報告，請查核原始紀錄。");
    }
    if (snapshot) {
      lines.push((client ? "伺服器" : "模擬") + "取樣　" + snapshot.sampled);
      if (snapshot.until) lines.push("租約到期　" + snapshot.until);
    }
    if (leaseLabel(job)) lines.push("租約無法證明程序在線或已停止。" +
      (client ? "重新查核會清空未送出的內容。" : ""));
  }
  el("recheck").hidden = !client || !job || !leaseLabel(job);
  el("lease").textContent = lines.join("\n");
}

function showCloud(job) {
  const check = el("cloudcheck"), launch = el("cloudlaunch"), output = el("cloudreceipt");
  const hint = el("cloudhint");
  check.hidden = !client || job?.executor !== "ClaudeCode";
  launch.hidden = hint.hidden = true;
  check.disabled = false;
  launch.disabled = true;
  output.hidden = true;
  output.textContent = "";
  if (check.hidden) {check.onclick = launch.onclick = null; return;}
  const eligible = () => job.state === "queued" && job.attempt === 0 && !job.origin &&
    !model.locked && model.ready && !cloudAttempted.has(job.id);
  const read = async () => {
    if (check.onclick !== read || check.disabled) return;
    check.disabled = true;
    launch.hidden = hint.hidden = true;
    launch.disabled = true;
    output.hidden = false;
    output.textContent = "正在查詢正式資料庫收據…";
    const result = await client.rpc("r32_cloud_task_status",{p_task:job.id});
    if (check.onclick !== read) return;
    check.disabled = false;
    if(result.error || !Array.isArray(result.data)){
      output.textContent="UNKNOWN · 無法確認配送紀錄，禁止重送。";
      return;
    }
    if (!result.data.length) {
      output.textContent="未找到 Claude Cloud 配送紀錄。";
      launch.hidden=hint.hidden=!eligible();
      launch.disabled=!eligible();
      return;
    }
    output.textContent=result.data.map(r=>[
      r.kind === "stage" ? "歷史 Cloud 階段" : "Claude Cloud 文字分析",
      "配送 "+r.delivery+" · 執行 "+r.worker+(r.expired?" · 期限已到":""),
      "配送 ID "+r.dispatch,
      r.session ? "Session "+r.session : "尚無確認 Session"
    ].join("\n")).join("\n\n");
    // Any existing delivery, including UNKNOWN, permanently blocks blind resend.
  };
  check.onclick = read;
  launch.onclick = async () => {
    if(launch.disabled || check.onclick!==read || !eligible())return;
    launch.disabled=true; check.disabled=true; launch.hidden=hint.hidden=true;
    cloudAttempted.add(job.id);
    const request=crypto.randomUUID();
    output.textContent="正在提出一次配送請求 "+request+"；請勿重送。";
    const result=await client.cloudDispatch({action:"dispatch",request,task:job.id,title:job.title,brief:job.brief,scope:"text_analysis"});
    if (check.onclick!==read) return;
    check.disabled=false;
    if (result.data?.state==="SENT" && result.data?.task===job.id && result.data?.request===request){
      output.textContent="SENT · 雲端接受配送，等待執行；不代表已完成。";
    } else {
      output.textContent="尚未確認配送 · 請求 "+request+"。查核收據後再決定，請勿重送。";
    }
    // Block local retry even if the remote call timed out before its receipt was returned.
    const oldRead=read;
    check.onclick=async()=>{check.onclick=oldRead;await oldRead();launch.hidden=hint.hidden=true;launch.disabled=true;};
  };
}

function clearView() {
  showLease();
  showCloud();
  showReviews();
  showReturn();
  showMemory();
  current = proposal = undefined;
  topicId = undefined;
  for (const id of ["comments","inbox","counts","queue","topics","report","discussion","results","history"])
    el(id).replaceChildren();
  for (const id of ["proposal","meta","title","brief","notice","scopeinfo"]) el(id).textContent = "";
  for (const id of ["peer","decision","note","control","create","follow"]) el(id).reset();
  el("assign").textContent = "";
  el("peer").onsubmit = null;
  el("peer").hidden = el("follow").hidden = el("decision").hidden = el("create").hidden = el("detail").hidden = true;
}

function showReport(topic) {
  const panel = el("report");
  panel.replaceChildren();
  if (client && topic?.followup) {
    const item = topic.followup;
    panel.append(node("h3", "討論報告 · 版本 " + item.version), node("pre", item.report));
    if (item.decision) panel.append(node("p", (item.created ? "已派工 " + item.created : "已拒絕後續任務") +
      " · " + item.reason));
    return;
  }
  const report = topic?.report;
  if (!report) return;
  if (client || !validReport(topic)) {
    panel.append(node("p", "報告與討論紀錄不符，請人工核對。"));
    return;
  }
  panel.append(node("h3", report.intervention_requested ?
    "模擬討論已停止，請研究員介入" : "模擬討論已停止"));
  panel.append(node("p", report.dissent_turns.length ?
    "反對意見出現在第 " + report.dissent_turns.join("、") + " 輪" :
    "未記錄明示反對意見，共識尚未判定。"));
  const labels = new Map([["oppose","反對"], ["support","支持"], ["revise","修正"], ["question","提問"]]);
  panel.append(node("p", "停止原因 · " + report.reason));
  for (const row of report.statements) {
    if (row.status === "UNKNOWN") {
      panel.append(node("pre", "第 " + row.turn + " 輪 · " + row.speaker + " · " + row.event_id +
        " · UNKNOWN · 無已確認回覆，禁止重送，請人工核對。"));
      continue;
    }
    panel.append(node("small", "第 " + row.turn + " 輪 · " + row.speaker + " · " +
      (labels.get(row.stance) || "未表態") + " · " + row.event_id));
    panel.append(node("pre", (row.response || "無已確認回覆") +
      "\n證據 · " + (row.evidence || "未提供") + "\n待確認 · " + (row.uncertainty || "未提供")));
  }
}

function showMemory(topic) {
  const panel = el("memory");
  const form = el("reviewmemory");
  panel.replaceChildren();
  form.reset();
  form.hidden = true;
  form.onsubmit = null;
  el("revision").textContent = "";
  const labels = {approve:"已核准", reject:"已拒絕", return:"已退回修訂"};
  for (const row of topic?.memory ?? []) {
    const analysis = row.kind === "analysis";
    panel.append(node("h3", (analysis ? "一般分析" : "正式決策提案") + " · 第 " + row.version + " 版"),
      node("p", row.author + " · " + row.created), node("pre", row.body),
      node("pre", "證據 · " + row.evidence));
    if (analysis) continue;
    panel.append(node("pre", "理由 · " + row.rationale), node("pre", "影響 · " + row.impact));
    if (row.action) {
      panel.append(node("p", labels[row.action] + " · " + row.reviewer + " · " + row.decided),
        node("pre", row.reason));
    } else if (!model.locked) {
      el("revision").textContent = "審核第 " + row.version + " 版正式決策提案";
      form.hidden = false;
      const submit = event => {
        event.preventDefault();
        if (event.submitter && form.onsubmit === submit && topicId === row.thread &&
            current?.id === row.task)
          return perform(() => model.decideMemory(row, event.submitter.value,
            form.elements.reason.value), row.thread);
      };
      form.onsubmit = submit;
    }
  }
}

function discussion(job, selected) {
  const topic = job.threads.find(t => t.id === selected) || job.threads[0];
  topicId = topic?.id;
  el("topics").replaceChildren();
  for (const row of job.threads) {
    const button = node("button", row.id + " · " + (row.stop ? "已停止 (" + row.stop + ")" : "進行中"));
    if (row === topic) {
      button.className = "active";
      button.setAttribute("aria-current", "true");
    }
    button.onclick = () => discussion(job, row.id);
    el("topics").append(button);
  }
  showReport(topic);
  showMemory(topic);
  const follow = el("follow");
  follow.reset();
  const snapshot = model.locked ? null : client ?
    (topic?.followup?.decision === null ? topic.followup : null) : discussionProposal(job, topic);
  follow.hidden = !snapshot;
  follow.onsubmit = null;
  if (snapshot) {
    const proposed = client ? snapshot : topic.proposal;
    el("followtext").textContent = proposed.title + "\n" + displayBrief(proposed.brief);
    const submitFollow = event => {
      event.preventDefault();
      if (!event.submitter || current?.id !== snapshot.task || topicId !== snapshot.thread ||
          follow.onsubmit !== submitFollow) return;
      return perform(() => model.decideDiscussion(snapshot, event.submitter.value,
        follow.elements.executor.value, follow.elements.reason.value), topic.id);
    };
    follow.onsubmit = submitFollow;
  } else if (!client && topic?.decision) {
    el("report").append(node("p", (topic.decision.task ? "已派工 " + topic.decision.task :
      "已拒絕後續任務") + " · " + topic.decision.reason));
  }
  const lines = topic?.messages.length ? topic.messages : topic?.report ? [] : [topic ? "尚無留言" : "尚無討論串"];
  el("discussion").replaceChildren(...lines.map(text => node("pre", text)));
  el("note").reset();
  el("note").hidden = !topic || !!topic.stop || !!model.locked;
  el("open").hidden = !!model.locked;
  const scope = topic?.scope;
  el("scopeinfo").textContent = scope ?
    "ChatGPT ↔ " + (scope.peer === "ClaudeCode" ? "Claude Code" : "Claude") +
    " · 已收 " + scope.received + " / " + scope.cap + " 筆 · " +
    (topic.stop ? "已停止收件" : "僅限收件") + " · " + scope.owner + " · " + scope.opened :
    topic ? "未取得本串 AI 收件授權紀錄" : "";
  const form = el("scope");
  form.reset();
  form.hidden = !!model.locked || !!client && !model.supportsScopes;
  const submitScope = event => {
    event.preventDefault();
    if (form.hidden || form.onsubmit !== submitScope || job.threads !== current?.threads) return;
    const fields = form.elements;
    return perform(() => model.discuss(job, "scoped", null,
      {peer:fields.peer.value, cap:Number(fields.cap.value)}), result => result.openedThread);
  };
  form.onsubmit = submitScope;
  const comments = el("comments");
  comments.replaceChildren();
  if (!job.comments?.length) return;
  comments.append(node("h3", "待加入討論的 GitHub 留言"));
  for (const item of job.comments) {
    comments.append(node("small", "儲存庫 " + item.repository + " · Issue #" + item.number +
      " · 留言 " + item.source + " · 發送者 " + item.sender));
    comments.append(node("pre", item.body));
    const button = node("button", "加入目前討論串");
    button.disabled = !topic || !!topic.stop || !!model.locked;
    button.onclick = () => perform(() => model.attach(job, topic.id, item), topic.id);
    comments.append(button);
  }
}


function showInbox(item) {
  proposal = item ? {...item} : undefined;
  el("inbox").replaceChildren();
  for (const row of model.proposals) {
    const status = row.task ? "已派工" : row.reason ? "已拒絕" : "待核准";
    const button = node("button", "#" + row.number + " · " + status + " · " + row.title);
    if (row === item) button.className = "active";
    button.onclick = () => showInbox(row);
    el("inbox").append(button);
  }
  const valid = !!researchSpec(item?.body);
  el("issueapprove").disabled = !valid;
  el("proposal").textContent = item ? [
    "儲存庫 " + item.repository + " · 發送者 " + item.sender,
    "Issue #" + item.number + " · delivery " + item.delivery,
    item.title, displayBrief(item.body), "SHA-256 " + item.digest,
    item.reason ? (item.task || "已拒絕") + " · " + item.reason : valid ? "請先核對來源、範圍及驗收條件。" :
      "缺少有效的 research/v1 規格，無法核准派工。"
  ].join("\n") : "尚無提案";
  el("decision").reset();
  el("decision").hidden = !item || !!item.reason || !!model.locked;
}

el("decision").onsubmit = event => {
  event.preventDefault();
  if (!event.submitter) return;
  const fields = event.target.elements;
  return perform(() => model.decide(proposal, event.submitter.value,
    fields.executor.value, fields.reason.value));
};

function render(job, notice = "", focus = true, selected) {
  el("create").hidden = !!model.locked;
  el("detail").hidden = !job;
  const selectedProposal = model.proposals.find(p => p.delivery === proposal?.delivery) || model.proposals[0];
  if (!proposal || proposal.delivery !== selectedProposal?.delivery ||
      proposal.digest !== selectedProposal.digest || proposal.reason !== selectedProposal.reason)
    showInbox(selectedProposal);
  current = {...job};
  el("notice").textContent = model.locked ? "寫入結果不明，僅供核對。禁止重送。" : notice;
  el("counts").replaceChildren();
  for (const [state, label] of Object.entries(states)) {
    const count = model.jobs.filter(j => j.state === state).length;
    if (!count) continue;
    const card = node("article", label);
    card.append(node("b", count));
    el("counts").append(card);
  }
  el("queue").replaceChildren();
  for (const row of model.jobs) {
    const button = node("button", row.title + "\n" + row.executor + " · " + (leaseLabel(row) || states[row.state]));
    if (row === job) {
      button.className = "active";
      button.setAttribute("aria-current", "true");
    }
    button.onclick = () => render(row);
    el("queue").append(button);
  }
  showLease(job);
  showCloud(job);
  showReturn(job);
  showReviews(job);
  if (!job) return;
  discussion(job, selected);
  el("meta").textContent = [job.id, job.executor, states[job.state], "執行次數 " + job.attempt].join("　");
  el("title").textContent = job.title;
  el("brief").textContent = displayBrief(job.brief);
  for (const id of ["results", "history"]) {
    const items = job[id].length ? job[id] : ["尚無紀錄"];
    el(id).replaceChildren(...items.map(text => node("pre", text)));
  }
  const reviewer = !model.locked && peerExecutor(job);
  el("peer").reset();
  el("peer").hidden = !reviewer;
  el("assign").textContent = reviewer ? "將成果 " + job.submission.event + " 交給 " + reviewer + " 審查" : "";
  el("peer").onsubmit = event => {
    event.preventDefault();
    return perform(() => model.requestPeer(job, event.target.elements.reason.value));
  };
  const allowed = model.locked ? [] : actions(job.state);
  el("control").reset();
  el("control").hidden = !allowed.length;
  for (const id of ["cancel", "approve", "reject"]) {
    el(id).hidden = !allowed.includes(id);
    el(id).disabled = el(id).hidden;
  }
  el("pending").hidden = job.state !== "cancel_requested";
  if (focus) el("detail").focus();
}

async function perform(operation, selected, form) {
  try {
    const job = await operation();
    if (client && !model.ready) return;
    if (form) form.reset();
    render(job, client ? "已更新。" : "模擬操作已記錄。", true, typeof selected === "function" ? selected(job) : selected);
  } catch (error) { el("notice").textContent = error.message; }
}

el("create").onsubmit = event => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(event.target));
  return perform(() => model.create(fields), undefined, event.target);
};
el("control").onsubmit = event => {
  event.preventDefault();
  if (!event.submitter) return;
  return perform(() => model.apply(current, event.submitter.value,
    event.target.elements.reason.value), topicId);
};
el("open").onclick = () => perform(() => model.discuss(current, "open"), result => result.openedThread);
el("stop").onclick = () => perform(() => model.discuss(current, "stop", topicId), topicId);
el("note").onsubmit = event => {
  event.preventDefault();
  return perform(() => model.discuss(current, "note", topicId, event.target.elements.body.value), topicId);
};
if (client) {
  clearView();
  el("mode").textContent = "正式環境 · 未登入";
  el("description").textContent = "使用既有研究員帳號登入。更新時會清空未送出的內容。";
  el("dispatch").textContent = "派發任務";
  el("reset").hidden = true;
  el("refresh").hidden = el("logout").hidden = true;
  function showAuthentication(signedIn) {
    el("auth-panel").hidden = signedIn;
    el("workbench").hidden = !signedIn;
    el("counts").hidden = !signedIn;
    el("refresh").hidden = el("logout").hidden = !signedIn;
    el("mode").textContent = signedIn ? "正式環境 · 已驗證研究員" : "正式環境 · 未登入";
  }
  showAuthentication(false);
  client.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") {
      showAuthentication(false);
      el("password").value = "";
    }
  });
  el("login").onsubmit = async event => {
    event.preventDefault();
    const button = el("sign-in"), notice = el("auth-notice");
    if (button.disabled) return;
    button.disabled = true;
    notice.textContent = "正在驗證登入…";
    const email = el("email").value.trim(), password = el("password").value;
    el("password").value = "";
    try {
      const result = await client.auth.signInWithPassword({email,password});
      if (result.error) throw Error(result.error);
      await model.refresh();
      showAuthentication(true);
      notice.textContent = "";
      render(model.jobs[0], "已連線至正式資料庫。", false);
    } catch(error) {
      await client.auth.signOut();
      showAuthentication(false);
      notice.textContent = error.message || "登入未通過。";
    } finally { button.disabled = false; }
  };
  async function reload(selected) {
    try {
      await model.refresh();
      const row = selected ? model.jobs.find(j => j.id === selected) : model.jobs[0];
      render(row, selected && !row ? "找不到原任務，請重新選擇。" : "已讀取任務。", false);
    } catch (error) { await client.auth.signOut(); showAuthentication(false); el("auth-notice").textContent = error.message; }
  }
  el("refresh").onclick = () => reload();
  el("recheck").onclick = () => reload(current?.id);
  el("logout").onclick = async () => {
    try {
      await model.logout();
      showAuthentication(false);
      el("auth-notice").textContent = "已登出。";
    } catch (error) { showAuthentication(false); el("auth-notice").textContent = error.message; }
  };
} else {
  el("reset").onclick = () => {
    proposal = undefined;
    model = offline();
    el("create").reset();
    render(model.jobs[0], "已重設範例。", false);
  };
  render(model.jobs[0], "", false);
}
