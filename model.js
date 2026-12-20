"use strict";
// Offline RPC contract preview. No network transport or authentication.
const states = Object.freeze({
  queued: "排隊中", running: "已領取", review: "待你審核：核准或退回成果", approved: "已核准",
  rejected: "已退回", failed: "失敗", unknown: "狀態不明：先人工核對",
  cancel_requested: "待確認停止", cancelled: "已取消"
});

function field(value, max = 8000) {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") ||
      Array.from(value).length > max) throw Error("請檢查必填欄位與字數。");
  return value.trim();
}

function createRequest({title, brief, executor, inputs, acceptance, scope, version, seconds}) {
  // Legacy text tasks can still be displayed.
  if ([inputs, acceptance, scope, version, seconds].some(v => v !== undefined)) {
    const number = (value, limit) => {
      if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value) || Number(value) > limit)
        throw Error("請核對版本與單段期限。");
      return Number(value);
    };
    if (!["read-only", "workspace-write"].includes(scope)) throw Error("未知執行範圍。");
    brief = JSON.stringify({acceptance: field(acceptance), goal: field(brief), inputs: field(inputs),
      schema: "research/v1", scope, seconds: number(seconds, 600), version: number(version, 2147483647)});
  }
  if (!["Codex", "ClaudeCode"].includes(executor)) throw Error("未知代理。");
  return {rpc: "create_research_task", args: {
    p_title: field(title, 100), p_brief: field(brief), p_executor: executor
  }};
}

function actions(state) {
  if (state === "review") return ["approve", "reject"];
  return ["queued", "running", "unknown"].includes(state) ? ["cancel"] : [];
}

function controlRequest(task, action, reason) {
  if (!actions(task.state).includes(action)) throw Error("此狀態不允許操作。");
  const ref = {p_task: task.id, p_attempt: task.attempt};
  if (action === "cancel")
    return {rpc: "cancel_research_task", args: {...ref, p_reason: field(reason)}};
  return {rpc: "review_research_task", args: {...ref, p_action: action, p_body: field(reason)}};
}

function peerExecutor(job) {
  const item = job.submission;
  if (job.origin || job.state !== "review" || !item || item.peer !== null ||
      item.attempt !== job.attempt || item.task !== job.id || !job.results.length) return null;
  return job.executor === "Codex" ? "ClaudeCode" : job.executor === "ClaudeCode" ? "Codex" : null;
}

function peerRequest(job, reason) {
  const executor = peerExecutor(job);
  if (!executor) throw Error("請核對成果版本與審查任務。");
  return {rpc: "request_research_peer", args: {p_task: job.id, p_attempt: job.attempt,
    p_event: job.submission.event, p_executor: executor, p_reason: field(reason)}};
}

function preview() {
  let seq = 0;
  const jobs = [];
  const proposals = [{delivery: "00000000-0000-4000-8000-000000000042", digest: "a".repeat(64), repository: "7",
    number: "42", sender: "13", title: "檢查欄位一致性", body: JSON.stringify({
      acceptance:"列出缺漏欄名及差異筆數", goal:"比對欄名", inputs:"兩份合成樣本",
      schema:"research/v1", scope:"read-only", seconds:120, version:1}),
    task: null, reason: null}];
  function add({p_title, p_brief, p_executor}) {
    const job = {id: "mock-" + (++seq), title: p_title, brief: p_brief, executor: p_executor,
      state: "queued", attempt: 0, results: [], threads: [], history: ["派發給 " + p_executor]};
    jobs.unshift(job);
    return job;
  }
  const active = add(createRequest({title: "比對合成樣本", brief: "核對兩組樣本的筆數與來源。", executor: "ClaudeCode"}).args);
  active.threads.push({id: "sample-check", stop: "escalate", messages: [],
    proposal: {title: "核對取樣規則", brief: "以兩組合成資料核對識別碼，列出重複項及可判定的取樣規則。"},
    report: {mode: "MOCK", thread: "sample-check", reason: "escalate",
      intervention_requested: true, dissent_turns: [1], statements: [
        {turn: 1, status: "REPLIED", manual: 0, event_id: "sample-1", speaker: "Claude", stance: "oppose",
          response: "筆數相同仍可能有重複樣本。", evidence: "第二組的第 2、3 筆識別碼相同。",
          uncertainty: "尚未確認是否允許重複取樣。"},
        {turn: 2, status: "REPLIED", manual: 0, event_id: "sample-2", speaker: "ChatGPT", stance: "revise",
          response: "請研究員確認取樣規則後再比對。", evidence: "第一組識別碼皆唯一。",
          uncertainty: "兩組的取樣規則可能不同。"}
      ]}});
  active.threads[0].proposal.reportVersion = JSON.stringify(active.threads[0].report);
  active.state = "running";
  active.attempt = 1;
  active.observation = {sampled:"2026-12-14T01:00:00.000000Z", until:"2026-12-14T01:01:00.000000Z"};
  active.history.push("模擬領取");
  const review = add(createRequest({title: "整理測試資料缺口", brief: "列出缺失欄位並附上合成證據。", executor: "Codex"}).args);
  review.state = "review";
  review.attempt = 1;
  review.results.push("樣本 A 有 3 筆，其中第 2 筆缺少時間戳。僅供介面測試。");
  review.threads.push({id: "topic-0", stop: null,
    messages: ["ChatGPT · 缺漏會影響排序嗎？", "Claude · 會。第 2 筆無法確定先後。"]});
  review.history.push("模擬領取", "模擬送審");
  return {
    jobs, proposals,
    submissions: [{task: review.id, attempt: 1, event: "1", peer: null}],
    requestPeer(job, reason) {
      if (!jobs.includes(job)) throw Error("請重新核對成果。");
      const {args} = peerRequest(job, reason);
      const peer = add({p_title:"獨立交叉審查", p_brief:args.p_reason, p_executor:args.p_executor});
      peer.origin = args.p_event;
      job.submission.peer = peer.id;
      peer.history.push("來源任務 " + job.id + " · 成果 " + peer.origin);
      job.history.push("交叉審查任務 " + peer.id);
      return peer;
    },
    decide(item, action, executor, reason) {
      const {args} = decisionRequest(pendingIssue(proposals, item), action, executor, reason);
      const row = proposals.find(r => r.delivery === args.p_delivery && r.digest === args.p_digest);
      if (!row || row.reason) throw Error("提案已更新。");
      const job = action === "approve" ? add({
        p_title: row.title, p_brief: row.body, p_executor: args.p_executor
      }) : null;
      if (job && row.delivery === "00000000-0000-4000-8000-000000000042") job.comments = [{
        delivery: "mock-comment", digest: "c".repeat(64), sender: "13", source: "52",
        repository: row.repository, number: row.number, body: "ChatGPT · <b>合成留言</b>"
      }];
      row.reason = args.p_reason;
      row.task = job?.id || null;
      return job || jobs[0];
    },
    decideDiscussion(snapshot, action, executor, reason) {
      const source = jobs.find(j => j.id === snapshot?.task);
      const topic = source?.threads.find(t => t.id === snapshot?.thread);
      const fresh = discussionProposal(source, topic);
      if (!fresh || fresh.version !== snapshot.version || !["approve","reject"].includes(action))
        throw Error("提案已變更或已處理。");
      const note = field(reason);
      const job = action === "approve" ? add(createRequest({...topic.proposal, executor}).args) : null;
      topic.decision = {action, reason: note, task: job?.id || null, version: fresh.version};
      source.history.push((job ? "核准後續任務 " + job.id : "拒絕後續任務") + " · " + topic.id + " · " + note);
      if (job) {
        job.origin = {task: source.id, thread: topic.id, version: fresh.version};
        job.history.push("來源任務 " + source.id + " · 討論串 " + topic.id + " · " + note);
      }
      return job || source;
    },
    attach(task, thread, item) {
      const job = jobs.find(j => j.id === task.id);
      const {args} = attachRequest(job, thread, item);
      const index = job.comments.findIndex(c => c.delivery === args.p_delivery);
      const [comment] = job.comments.splice(index, 1);
      job.threads.find(t => t.id === thread).messages.push("GitHub #" + comment.sender + " · " + comment.body);
      return job;
    },
    discuss(task, action, thread, body) {
      const job = jobs.find(j => j.id === task.id);
      const {args} = discussionRequest(task, action, thread, body);
      if (action === "open" || action === "scoped") {
        const topic = {id: "topic-" + (++seq), stop: null, messages: []};
        if (action === "scoped")
          topic.scope = {peer:args.p_peer, cap:args.p_limit, received:0, owner:"模擬研究員", opened:"離線"};
        job.threads.unshift(topic);
        job.openedThread = topic.id;
      } else {
        const topic = job.threads.find(t => t.id === args.p_thread);
        if (!topic || topic.stop) throw Error("討論已停止或不存在。");
        if (action === "stop") topic.stop = "manual";
        else topic.messages.push("研究員 · " + args.p_body);
      }
      return job;
    },
    create(form) { return add(createRequest(form).args); },
    apply(snapshot, action, reason) {
      const {args} = controlRequest(snapshot, action, reason);
      const job = jobs.find(j => j.id === args.p_task);
      if (!job || job.attempt !== args.p_attempt || job.state !== snapshot.state)
        throw Error("狀態已更新，請重新選擇。");
      job.state = action === "cancel" ? (job.state === "queued" ? "cancelled" : "cancel_requested")
        : action === "approve" ? "approved" : "rejected";
      delete job.observation;
      job.history.push(states[job.state] + " · " + (args.p_body || args.p_reason));
      return job;
    }
  };
}

function discussionRequest(task, action, thread, body) {
  if (action === "scoped") {
    if (!["Claude","ClaudeCode"].includes(body?.peer) ||
        !Number.isInteger(body.cap) || body.cap < 1 || body.cap > 5)
      throw Error("請選擇參與者和 1 至 5 筆 AI 訊息。");
    return {rpc: "open_scoped_thread", args: {p_task:task.id, p_peer:body.peer, p_limit:body.cap}};
  }
  if (action === "open") return {rpc: "open_research_thread", args: {p_task: task.id}};
  if (!task.threads.some(t => t.id === thread && !t.stop)) throw Error("請選擇進行中的討論。");
  if (action === "stop") return {rpc: "stop_research_thread", args: {p_thread: thread}};
  if (action === "note") return {rpc: "note_research_thread", args: {p_thread: thread, p_body: field(body)}};
  throw Error("未知操作。");
}

function attachRequest(job, thread, item) {
  if (!job?.threads.some(t => t.id === thread && !t.stop) ||
      !job.comments?.some(c => c.delivery === item.delivery && c.digest === item.digest))
    throw Error("請核對留言來源及進行中的討論串。");
  return {rpc: "attach_research_comment", args: {
    p_delivery: item.delivery, p_digest: item.digest, p_thread: thread
  }};
}

// A UI selection is a copy. Bind it to exactly one current, undecided source.
function issueSource(rows, item) {
  const matches = rows.filter(r => r.delivery === item?.delivery ||
    (r.repository === item?.repository && r.number === item?.number));
  const row = matches[0];
  if (matches.length !== 1 || ["delivery","digest","repository","number","sender","title","body"]
      .some(k => row[k] !== item[k]) ||
      typeof row.delivery !== "string" || !row.delivery ||
      typeof row.digest !== "string" || !/^[0-9a-f]{64}$/.test(row.digest) ||
      [row.repository,row.number,row.sender].some(v => typeof v !== "string" || !/^[1-9][0-9]{0,18}$/.test(v)))
    throw Error("請重新核對提案來源。");
  field(row.title, 100);
  field(row.body);
  return row;
}

function pendingIssue(rows, item) {
  const row = issueSource(rows, item);
  if ([row.task,row.reason,item.task,item.reason].some(v => v !== null))
    throw Error("提案已更新。");
  return Object.freeze({...row});
}

function decisionRequest(item, action, executor, reason) {
  if (action === "approve" && !researchSpec(item?.body))
    throw Error("請先提供完整的 research/v1 任務規格。");
  if (!item || item.reason || !["approve", "reject"].includes(action))
    throw Error("此提案無法處理。");
  if (action === "approve" && !["Codex", "ClaudeCode"].includes(executor))
    throw Error("未知代理。");
  return {rpc: "decide_research_issue", args: {
    p_delivery: item.delivery, p_digest: item.digest, p_action: action,
    p_executor: action === "approve" ? executor : null, p_reason: field(reason)
  }};
}


function validStatement(row, index, rows) {
  const present = v => typeof v === "string" && !!v.trim();
  if (!row || row.turn !== index + 1 || !present(row.event_id) ||
      !["Claude","ClaudeCode","ChatGPT"].includes(row.speaker) ||
      rows.slice(0,index).some(old => old.event_id === row.event_id)) return false;
  const position = [row.stance, row.evidence, row.uncertainty];
  if (row.status === "UNKNOWN")
    return index === rows.length - 1 && row.response === null && row.manual === null &&
      position.every(v => v === null);
  return row.status === "REPLIED" && present(row.response) && [0,1].includes(row.manual) &&
    (position.every(v => v === null) ||
      (["oppose","question","support","revise"].includes(row.stance) && position.every(present)));
}

function validReport(topic) {
  const report = topic?.report;
  if (!report) return false;
  return !(report.mode !== "MOCK" || report.thread !== topic.id ||
      !topic.stop || report.reason !== topic.stop ||
      report.intervention_requested !== (topic.stop === "escalate") ||
      !Array.isArray(report.statements) || !Array.isArray(report.dissent_turns) ||
      report.statements.length > 5 ||
      !report.statements.every(validStatement) ||
      (report.reason === "timeout" && report.statements.at(-1)?.status !== "UNKNOWN") ||
      JSON.stringify(report.dissent_turns) !== JSON.stringify(report.statements
        .filter(row => row.stance === "oppose").map(row => row.turn)));
}

function discussionProposal(job, topic) {
  if (!job || !topic?.proposal || topic.decision || !validReport(topic) ||
      !topic.report.statements.length || topic.report.statements.some(row => row.status !== "REPLIED") ||
      topic.proposal.reportVersion !== JSON.stringify(topic.report) || !job.threads.includes(topic)) return null;
  return {task: job.id, thread: topic.id, version: JSON.stringify(topic.proposal)};
}

function researchSpec(brief) {
  try {
    field(brief);
    const row = JSON.parse(brief);
    // As in Assignment.from_queue, retain whitespace inside each text value.
    for (const key of ["acceptance","goal","inputs"]) {
      field(row[key]);
      if (/[\uD800-\uDFFF]/u.test(row[key])) return null;
    }
    if (row.schema === "research/v1" && ["read-only","workspace-write"].includes(row.scope) &&
        Number.isInteger(row.seconds) && row.seconds >= 1 && row.seconds <= 600 &&
        Number.isInteger(row.version) && row.version >= 1 && row.version <= 2147483647 &&
        JSON.stringify({acceptance:row.acceptance, goal:row.goal, inputs:row.inputs,
          schema:row.schema, scope:row.scope, seconds:row.seconds, version:row.version}) === brief)
      return row;
  } catch { /* Display malformed and legacy text verbatim. */ }
  return null;
}

function displayBrief(brief) {
  const row = researchSpec(brief);
  return row ? ["規格 v" + row.version + " · " + row.seconds + " 秒 · 要求 " + row.scope,
    "目標　" + row.goal, "資料　" + row.inputs, "驗收　" + row.acceptance].join("\n") : brief;
}

// Compare an optional Edge dispatch response with the independent owner readback.
// A stored session alone never establishes inference or an original chat wake.
function cloudStatus(job, row, edge) {
  if (!row || row.task !== job.id || job.executor !== "ClaudeCode" ||
      typeof row.dispatch !== "string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(row.dispatch) ||
      !["UNCLAIMED","CLAIMED","SUBMITTED"].includes(row.worker))
    throw Error("unknown dispatch");
  const claimed = row.worker !== "UNCLAIMED";
  if (claimed ? !Number.isSafeInteger(row.attempt) || row.attempt < 1 || row.attempt !== job.attempt :
                row.attempt !== null || job.attempt !== 0) throw Error("stale receipt");
  if (row.state !== "SENT") {
    if (!["UNKNOWN","SENDING"].includes(row.state) || claimed || row.session !== null || edge !== undefined)
      throw Error("inconsistent receipt");
    return row.state + " · 尚無送達確認，禁止重送。";
  }
  const sid = row.session;
  if (typeof sid !== "string" || !/^(?:[A-Za-z0-9_-]{28}|session_[A-Za-z0-9_-]{1,120})$/.test(sid))
    throw Error("invalid session");
  const urlId = typeof edge?.session_url === "string" ?
    /^https:\/\/claude\.ai\/code\/([A-Za-z0-9_-]+)$/.exec(edge.session_url)?.[1] : undefined;
  if (edge !== undefined && (edge?.state !== "SENT" || edge.dispatch !== row.dispatch ||
      urlId !== sid || (edge.session !== undefined && edge.session !== sid)))
    throw Error("mismatched session");
  const state = {UNCLAIMED:"尚未領取",CLAIMED:"已領取",SUBMITTED:"已提交，成果審核另計"}[row.worker];
  return ["Claude Code Cloud · SENT · " + state, "配送 " + row.dispatch, "Session " + sid].join("\n");
}
