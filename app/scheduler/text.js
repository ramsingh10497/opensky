// A fresh, text-only Codex thread for each occurrence. No desktop callback,
// dynamic tool, microphone or screenshot is registered.
async function accountKey(server) {
  const { account } = await server.request("account/read", {
    refreshToken: false,
  });
  if (account?.type !== "chatgpt" || !account.email)
    throw Error("ChatGPT sign-in required");
  return require("node:crypto")
    .createHash("sha256")
    .update(account.email)
    .digest("hex");
}
async function currentAccount() {
  const { Server } = require("../codex");
  const server = new Server();
  try {
    await server.open();
    return await accountKey(server);
  } finally {
    server.close();
  }
}
async function textTask(
  prompt,
  { signal, model, Transport, account, check } = {},
) {
  const { Server } = require("../codex");
  const server = new (Transport || Server)();
  let finish;
  const completed = new Promise((resolve, reject) => {
    finish = { resolve, reject };
  });
  // Install rejection handling before startup can fail.
  completed.catch(() => {});
  const abort = () => {
    finish.reject(Error("Cancelled"));
    server.close();
  };
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 120000);
  let thread,
    turn,
    reply = "";
  const queued = [];
  function receive(message) {
    const { id, method, params: p } = message;
    if (id != null) {
      server.send({ id, result: { success: false, contentItems: [] } });
      return;
    }
    if (!turn) {
      queued.push(message);
      return;
    }
    if (p?.threadId !== thread || (p.turnId || p.turn?.id) !== turn) return;
    if (method === "item/agentMessage/delta") {
      reply += p.delta || "";
      if (reply.length > 32768) abort();
    }
    if (method === "turn/completed") {
      if (p.turn.status !== "completed")
        finish.reject(Error("Scheduled request failed"));
      else finish.resolve(reply);
    }
  }
  server.onEvent = receive;
  server.onError = () => finish.reject(Error("Scheduled connection failed"));
  try {
    if (signal?.aborted) throw Error("Cancelled");
    if (!(await server.account())) throw Error("ChatGPT sign-in required");
    if (!account || account !== (await accountKey(server)))
      throw Error("Scheduled account changed");
    const cwd = require("node:os").tmpdir();
    const { config } = await server.request("config/read", { cwd });
    if (!config) throw Error("Scheduled connection unavailable");
    const mcp_servers = Object.fromEntries(
      Object.keys(config.mcp_servers || {}).map((name) => [
        name,
        { enabled: false },
      ]),
    );
    const start = await server.request("thread/start", {
      model,
      ephemeral: true,
      cwd,
      sandbox: "read-only",
      approvalPolicy: "never",
      environments: [],
      dynamicTools: [],
      baseInstructions:
        "Answer the supplied scheduled prompt using text only. You have no tools or live data. Do not claim to have performed external actions.",
      developerInstructions: "",
      config: { mcp_servers, agents: { enabled: false } },
    });
    thread = start.thread.id;
    // Thread setup may have outlived the sign-in originally reviewed.
    if (signal?.aborted) throw Error("Cancelled");
    if (account !== (await accountKey(server)))
      throw Error("Scheduled account changed");
    if (signal?.aborted) throw Error("Cancelled");
    check?.();
    const started = await server.request("turn/start", {
      threadId: thread,
      input: [{ type: "text", text: prompt, text_elements: [] }],
      effort: "low",
      serviceTierForTurn: "default",
    });
    turn = started.turn.id;
    for (const item of queued.splice(0)) receive(item);
    return await completed;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    server.close();
  }
}
module.exports = { textTask, currentAccount };
