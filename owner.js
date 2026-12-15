"use strict";
// A trusted build can inject an isolated Supabase browser client. No SDK,
// project URL, sign-in method, persisted session or secrets in this preview.
function ownerWorkspace(client, clearView) {
  const uuid = value => typeof value === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
  let generation = 0;
  let ready = false;
  let supportsScopes = false;
  let busy = false;
  let uncertain = false;
  let signingOut = false;
  let ownerId;
  let jobs = [];
  let proposals = [];
  function clear() {
    generation++;
    ready = false;
    supportsScopes = false;
    ownerId = undefined;
    jobs = [];
    proposals = [];
    clearView();
  }
  client.auth.onAuthStateChange(event => {
    if (["SIGNED_OUT", "SIGNED_IN", "USER_UPDATED", "PASSWORD_RECOVERY"].includes(event)) clear();
  });

  // Optional telemetry must never prevent cancellation. Ignore inconsistent
  // snapshots as a whole, including any inline observation from an older RPC.
  function observations(data) {
    const active = new Map();
    for (const job of data.jobs) {
      delete job.observation;
      if (["running","unknown","cancel_requested"].includes(job.state)) active.set(job.id, job);
    }
    function utc(value) {
      return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value.slice(0,23) + "Z";
    }
    if (!utc(data.sampled) || !Array.isArray(data.leases) || data.leases.length !== active.size) return;
    const checked = new Map();
    for (const row of data.leases) {
      const job = active.get(row?.task);
      if (!job || checked.has(job) || !Number.isSafeInteger(row.attempt) || row.attempt < 1 ||
          job.attempt !== row.attempt || job.state !== row.state || job.executor !== row.executor ||
          !["Codex","ClaudeCode"].includes(row.executor) ||
          (row.state === "running" ? !utc(row.until) : row.until !== null)) return;
      checked.set(job, Object.freeze({sampled:data.sampled, until:row.until}));
    }
    for (const [job, snapshot] of checked) job.observation = snapshot;
  }

  function controls(data) {
    const byTask = new Map();
    for (const job of data.jobs) {
      delete job.control;
      byTask.set(job.id, job);
    }
    if (!Array.isArray(data.controls)) return;
    const records = new Map();
    for (const row of data.controls) {
      const job = byTask.get(row?.task);
      if (!job || !Number.isSafeInteger(job.attempt) || job.attempt !== row.attempt ||
          typeof row.mine !== "boolean" || typeof row.body !== "string" || !row.body.trim()) return;
      const prior = records.get(job);
      if (row.kind === "stop_confirmed") {
        if (prior?.kind !== "cancel_requested" || prior.mine !== row.mine || prior.digest ||
            job.state !== "cancelled" || !/^[0-9a-f]{64}$/.test(row.body)) return;
        prior.digest = row.body;
      } else {
        if (prior || !((row.kind === "approve" && job.state === "approved") ||
            (row.kind === "reject" && job.state === "rejected") ||
            (row.kind === "cancelled" && job.state === "cancelled") ||
            (row.kind === "cancel_requested" && ["cancel_requested","cancelled"].includes(job.state)))) return;
        records.set(job, {kind:row.kind, body:row.body, mine:row.mine});
      }
    }
    for (const [job, receipt] of records) job.control = Object.freeze(receipt);
  }

  async function load(epoch) {
    const {data, error} = await client.rpc("research_workspace", {});
    if (generation !== epoch || error || !Array.isArray(data?.jobs) || !Array.isArray(data?.proposals)) throw Error("denied");
    if (data.scopes !== undefined && !Array.isArray(data.scopes)) throw Error("invalid scopes");
    if (new Set(data.jobs.map(j => j.id)).size !== data.jobs.length) throw Error("duplicate job");
    observations(data);
    controls(data);
    const knownThreads = new Set();
    for (const job of data.jobs) for (const topic of job.threads) {
      if (knownThreads.has(topic.id)) throw Error("duplicate thread");
      knownThreads.add(topic.id);
      delete topic.scope;
      delete topic.followup;
    }
    for (const row of data.scopes ?? []) {
      const job = data.jobs.find(j => j.id === row.task);
      const topic = job?.threads.find(t => t.id === row.thread);
      if (!topic || topic.scope || !["Claude","ClaudeCode"].includes(row.peer) ||
          !Number.isInteger(row.cap) || row.cap < 1 || row.cap > 5 ||
          !Number.isInteger(row.received) || row.received < 0 || row.received > row.cap ||
          row.received > topic.messages.length || (row.received === row.cap) !== (topic.stop === "limit") ||
          typeof row.opened !== "string" || !Number.isFinite(Date.parse(row.opened)))
        throw Error("invalid discussion scope");
      field(row.owner);
      topic.scope = Object.freeze({...row});
    }
    for (const item of data.followups ?? []) {
      const job = data.jobs.find(j => j.id === item.task);
      const topic = job?.threads.find(t => t.id === item.thread);
      if (!topic?.stop || topic.followup || !Number.isSafeInteger(item.version) || item.version < 1 ||
          ![null,"approve","reject"].includes(item.decision)) throw Error("invalid follow-up");
      field(item.report);
      field(item.title, 100);
      field(item.brief);
      if (item.decision === null) {
        if (item.reason !== null || item.created !== null) throw Error("partial decision");
      } else {
        field(item.reason);
        if (item.decision === "approve") field(item.created);
        else if (item.created !== null) throw Error("unexpected task");
      }
      topic.followup = Object.freeze({...item});
      if (item.created) {
        const linked = data.jobs.find(j => j.id === item.created);
        if (!linked || linked === job || linked.title !== item.title || linked.brief !== item.brief)
          throw Error("invalid follow-up task");
        linked.history.push("來源任務 " + job.id + " · 討論串 " + topic.id + " · 版本 " + item.version);
      }
    }
    // 0007 results and 0012 submissions both follow ascending event ID.
    const byTask = new Map();
    for (const job of data.jobs) {
      if (byTask.has(job.id)) throw Error("duplicate job");
      byTask.set(job.id, []);
      job.reviews = [];
    }
    let previous = 0n;
    for (const item of data.submissions ?? []) {
      const source = data.jobs.find(j => j.id === item.task);
      if (!source || typeof item.event !== "string" || !/^[1-9][0-9]{0,18}$/.test(item.event) ||
          BigInt(item.event) <= previous || BigInt(item.event) > 9223372036854775807n || !Number.isSafeInteger(item.attempt) ||
          item.attempt < 1 || item.attempt > source.attempt) throw Error("invalid submission");
      previous = BigInt(item.event);
      const rows = byTask.get(item.task);
      if (!Number.isSafeInteger(source.attempt) || rows.at(-1)?.attempt >= item.attempt)
        throw Error("ambiguous attempt");
      rows.push(item);
      if (item.attempt === source.attempt) {
        if (source.submission) throw Error("ambiguous submission");
        source.submission = Object.freeze({...item});
      }
    }
    for (const item of data.submissions ?? []) {
      if (item.peer === null) continue;
      const source = data.jobs.find(j => j.id === item.task);
      const peer = data.jobs.find(j => j.id === item.peer);
      const inputs = byTask.get(source.id);
      const outputs = byTask.get(item.peer);
      if (!peer || !["Codex","ClaudeCode"].includes(source.executor) ||
          peer.executor !== (source.executor === "Codex" ? "ClaudeCode" : "Codex") ||
          peer.origin || outputs.some(row => row.peer !== null) ||
          inputs.length !== source.results.length || outputs.length !== peer.results.length)
        throw Error("invalid reviewer");
      peer.origin = item.event;
      peer.history.push("來源任務 " + source.id + " · 第 " + item.attempt + " 次 · 成果 " + item.event);
      source.history.push("成果 " + item.event + " · 交叉審查任務 " + peer.id);
      const reports = peer.results.map((result, index) => {
        const report = JSON.parse(result);
        const output = outputs[index];
        if (BigInt(output.event) <= BigInt(item.event) || report.source_event !== item.event ||
            !["agree","disagree","inconclusive"].includes(report.verdict))
          throw Error("invalid peer report");
        for (const key of ["source","tests","observed","limitations","opinion"]) field(report[key]);
        source.history.push("交叉審查 · " + peer.executor + " · " + result);
        return {report, output};
      });
      source.reviews.push({item, body:source.results[inputs.indexOf(item)], reports,
        id:peer.id, executor:peer.executor, state:peer.state, attempt:peer.attempt});
    }
    const positiveId = value => typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value);
    for (const row of data.returns ?? []) {
      const job = data.jobs.find(j => j.id === row.task);
      const issues = data.proposals.filter(i => i.task === row.task);
      if (!job || job.release || job.state !== "approved" || job.attempt !== row.attempt ||
          !positiveId(row.event) || job.submission?.event !== row.event ||
          typeof row.body !== "string" || !row.body.trim() || job.results.at(-1) !== row.body ||
          issues.length !== 1 || !positiveId(row.repository) || !positiveId(row.number) ||
          issues[0].repository !== row.repository || issues[0].number !== row.number ||
          ![null,"READY","SENDING","UNKNOWN","SENT"].includes(row.state) ||
          (row.state === "SENT" ? !positiveId(row.comment) : row.comment !== null))
        throw Error("invalid return mapping");
      job.release = Object.freeze({...row});
    }
    for (const job of data.jobs) for (const topic of job.threads) topic.memory = [];
    for (const row of data.memory ?? []) {
      const topic = data.jobs.find(j => j.id === row.task)?.threads.find(t => t.id === row.thread);
      if (!topic?.stop || !topic.messages.length || !["analysis","proposal"].includes(row.kind) ||
          !["ChatGPT","Claude","ClaudeCode","Codex"].includes(row.author))
        throw Error("invalid memory source");
      const prior = topic.memory.filter(n => n.kind === row.kind).at(-1);
      if (row.version !== (prior?.version ?? 0) + 1) throw Error("missing revision");
      field(row.created);
      field(row.body);
      field(row.evidence);
      if (row.kind === "analysis") {
        if (row.action !== null || row.rationale !== null || row.impact !== null)
          throw Error("invalid analysis");
      } else {
        if ((prior && prior.action !== "return") ||
            ![null,"approve","reject","return"].includes(row.action))
          throw Error("invalid review");
        field(row.rationale);
        field(row.impact);
      }
      if (row.action !== null) {
        field(row.reason);
        field(row.reviewer);
        field(row.decided);
      } else if ([row.reason,row.reviewer,row.decided].some(v => v !== null))
        throw Error("partial review");
      topic.memory.push(Object.freeze({...row}));
    }
    jobs = data.jobs;
    proposals = data.proposals;
    supportsScopes = Array.isArray(data.scopes);
    ready = true;
  }

  async function refresh() {
    if (busy || signingOut) throw Error("操作進行中。");
    busy = true;
    clear();
    const epoch = generation;
    try {
      const {data, error} = await client.auth.getUser();
      if (epoch !== generation || error || !data?.user?.id) throw Error("invalid");
      ownerId = data.user.id;
      await load(epoch);
    } catch {
      clear();
      throw Error("請確認登入狀態、權限與連線。");
    } finally { busy = false; }
  }

  async function write({rpc, args}, taskId, proposal) {
    if (uncertain) throw Error("先前結果不明，請人工核對。此頁已鎖定寫入。");
    if (!ready || busy) throw Error("請先登入並更新資料，或等待操作完成。");
    busy = true;
    const epoch = generation;
    const opening = rpc === "open_scoped_thread" || rpc === "open_research_thread";
    const control = rpc === "review_research_task" || rpc === "cancel_research_task";
    const source = control && jobs.find(j => j.id === taskId);
    const expected = control && (args.p_action === "approve" ? "approved" :
      args.p_action === "reject" ? "rejected" : source.state === "queued" ? "cancelled" : "cancel_requested");
    const priorThreads = opening ? jobs.flatMap(j => j.threads.map(t => t.id)) : [];
    const priorJobs = proposal ? jobs.map(j => j.id) : [];
    let confirmed = false;
    let denied = false;
    try {
      const {data, error, status} = await client.rpc(rpc, args);
      if (error || !Number.isInteger(status) || status < 200 || status >= 300) {
        if ([400, 401, 403, 404, 409, 422].includes(status)) {
          confirmed = denied = true;
          throw Error("操作遭拒，請更新資料並確認權限。");
        }
        throw Error("unknown");
      }
      confirmed = true;
      if (epoch !== generation) throw Error("changed");
      await load(epoch);
      if (rpc === "decide_research_issue") {
        const receipt = issueSource(proposals, proposal);
        if (receipt.reason !== args.p_reason || receipt.task !== data)
          throw Error("missing issue decision");
        if (args.p_action === "reject") {
          if (data !== null) throw Error("unexpected task");
          return jobs[0];
        }
        const linked = jobs.find(job => job.id === data);
        if (!linked || !uuid(data) || priorJobs.includes(data) ||
            proposals.filter(row => row.task === data).length !== 1 ||
            linked.title !== proposal.title || linked.brief !== proposal.body ||
            linked.executor !== args.p_executor)
          throw Error("wrong issue assignment");
        return linked;
      }
      const result = jobs.find(job => job.id === (taskId || data));
      if (rpc === "create_research_task" && (!result || result.title !== args.p_title ||
          result.executor !== args.p_executor || result.brief !== args.p_brief)) {
        uncertain = true;
        throw Error("wrong assignment");
      }
      if (!result) throw Error("missing result");
      if (control) {
        const receipt = result.control;
        const stopped = expected === "cancel_requested" && result.state === "cancelled" && receipt?.digest;
        if (data !== expected || (result.state !== expected && !stopped) ||
            result.attempt !== args.p_attempt || result.executor !== source.executor ||
            !receipt?.mine || receipt.kind !== (args.p_action ?? expected) ||
            receipt.body !== (args.p_reason ?? args.p_body)) throw Error("missing control receipt");
      }
      if (rpc === "decide_research_followup") {
        const receipt = jobs.find(j => j.id === proposal.task)?.threads
          .find(t => t.id === args.p_thread)?.followup;
        if (!receipt || ["task","thread","version","title","brief","report"]
              .some(k => receipt[k] !== proposal[k]) ||
            receipt.decision !== args.p_action || receipt.reason !== args.p_reason ||
            receipt.created !== data || (args.p_action === "approve" &&
              (priorJobs.includes(data) || result.executor !== args.p_executor)))
          throw Error("missing follow-up decision receipt");
      }
      if (opening) {
        const topic = result.threads.find(t => t.id === data);
        if (!topic || typeof data !== "string" || !data || priorThreads.includes(data))
          throw Error("missing new thread");
        const scope = topic.scope;
        if (rpc === "open_scoped_thread" ?
            (!scope || scope.owner !== ownerId || scope.peer !== args.p_peer || scope.cap !== args.p_limit) :
            !!scope) throw Error("unexpected scope receipt");
        result.openedThread = data;
      }
      if (rpc === "stop_research_thread" &&
          result.threads.find(t => t.id === args.p_thread)?.stop !== "manual")
        throw Error("missing stop receipt");
      if (rpc === "request_research_peer" &&
          (result.origin !== args.p_event || result.executor !== args.p_executor ||
           !jobs.some(j => j.id === args.p_task && j.attempt === args.p_attempt &&
                         j.submission?.peer === result.id))) throw Error("wrong mapping");
      if (rpc === "decide_research_memory") {
        const receipt = result.threads.find(t => t.id === args.p_thread)?.memory.find(
          n => n.kind === "proposal" && n.version === args.p_version);
        if (receipt?.action !== args.p_action || receipt.reason !== args.p_reason ||
            receipt.reviewer !== ownerId)
          throw Error("missing decision receipt");
      }
      if (rpc === "authorize_research_return") {
        const row = result.release;
        if (!row?.state || row.event !== args.p_event || row.repository !== args.p_repository ||
            row.number !== args.p_issue || row.body !== args.p_expected) {
          uncertain = true;
          throw Error("missing authorization receipt");
        }
      }
      return result;
    } catch {
      if (!confirmed || (!denied && (control || opening || ["create_research_task","authorize_research_return","decide_research_issue",
          "decide_research_followup","decide_research_memory","stop_research_thread"].includes(rpc)))) uncertain = true;
      clear();
      if (uncertain) throw Error("寫入結果不明，禁止重送。請更新資料並人工核對。");
      if (denied) throw Error("操作遭拒，請更新資料並確認權限。");
      throw Error("寫入已回應，請重新讀取核對，勿重送。");
    } finally { busy = false; }
  }

  return {
    decideMemory(row, action, reason) {
      const topic = jobs.find(j => j.id === row.task)?.threads.find(t => t.id === row.thread);
      if (!topic?.memory.includes(row) || row.kind !== "proposal" || row.action !== null ||
          !["approve","reject","return"].includes(action)) throw Error("請重新核對決策版本。");
      return write({rpc: "decide_research_memory", args: {
        p_thread: row.thread, p_version: row.version, p_action: action, p_reason: field(reason)
      }}, row.task);
    },
    authorizeReturn(job, row) {
      if (!jobs.includes(job) || !row || row !== job.release || row.state !== null ||
          job.state !== "approved" || job.attempt !== row.attempt || job.id !== row.task)
        throw Error("請重新核對回寫內容。");
      return write({rpc: "authorize_research_return", args: {
        p_event: row.event, p_repository: row.repository, p_issue: row.number, p_expected: row.body
      }}, job.id);
    },
    requestPeer(job, reason) {
      if (!jobs.includes(job)) throw Error("請重新核對成果。");
      return write(peerRequest(job, reason));
    },
    decideDiscussion(item, action, executor, reason) {
      const job = jobs.find(j => j.id === item.task);
      const topic = job?.threads.find(t => t.id === item.thread);
      if (!topic?.stop || topic.followup !== item || item.decision ||
          !["approve","reject"].includes(action) ||
          (action === "approve" && !["Codex","ClaudeCode"].includes(executor)))
        throw Error("請重新核對提案。");
      return write({rpc: "decide_research_followup", args: {
        p_thread: item.thread, p_version: item.version, p_action: action,
        p_executor: action === "approve" ? executor : null, p_reason: field(reason)
      }}, action === "reject" ? item.task : undefined, item);
    },
    async cloudReceipt(job, edge) {
      if (!ready || !jobs.includes(job) || job.executor !== "ClaudeCode") throw Error("stale task");
      const epoch = generation;
      const {data, error, status} = await client.rpc("inspect_cloud_receipt", {p_task:job.id});
      if (error || status !== 200 || epoch !== generation || !jobs.includes(job))
        throw Error("unknown receipt");
      return cloudStatus(job, data, edge);
    },
    get proposals() { return proposals; },
    decide(item, action, executor, reason) {
      if (uncertain) throw Error("先前結果不明，此頁已鎖定寫入。");
      const snapshot = pendingIssue(proposals, item);
      if (!uuid(snapshot.delivery)) throw Error("請重新核對提案來源。");
      return write(decisionRequest(snapshot, action, executor, reason), undefined, snapshot);
    },
    get jobs() { return jobs; },
    get ready() { return ready; },
    get supportsScopes() { return supportsScopes; },
    get locked() { return uncertain; },
    refresh,
    async logout() {
      if (signingOut) throw Error("正在登出。");
      signingOut = true;
      clear();
      try {
        const {error} = await client.auth.signOut({scope: "local"});
        if (error) throw Error();
      } catch { throw Error("已清空畫面，伺服器登出尚未確認。"); }
      finally { signingOut = false; }
    },
    create: form => write(createRequest(form)),
    apply(job, action, reason) {
      if (!jobs.some(j => j.id === job.id && j.threads === job.threads &&
          j.state === job.state && j.attempt === job.attempt)) throw Error("請重新選擇任務。");
      return write(controlRequest(job, action, reason), job.id);
    },
    attach: (job, thread, item) => write(attachRequest(job, thread, item), job.id),
    discuss(job, action, thread, body) {
      if (action === "scoped" && !supportsScopes) throw Error("尚未接上討論授權服務。");
      if (!jobs.some(j => j.id === job.id && j.threads === job.threads)) throw Error("請重新選擇任務。");
      return write(discussionRequest(job, action, thread, body), job.id);
    }
  };
}
