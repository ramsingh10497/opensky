const test = require("node:test"),
  assert = require("node:assert/strict");
const { textTask } = require("../app/scheduler/text");
test("scheduled ChatGPT uses a fresh thread with no tools or screen and closes it", async () => {
  const requests = [];
  const toolReplies = [];
  let closed = false;
  class Transport {
    send(response) {
      toolReplies.push(response);
    }
    async account() {
      return true;
    }
    async request(method, args) {
      requests.push([method, args]);
      if (method === "account/read")
        return { account: { type: "chatgpt", email: "test@example.invalid" } };
      if (method === "config/read")
        return { config: { mcp_servers: { private: {} } } };
      if (method === "thread/start") return { thread: { id: "thread" } };
      if (method === "turn/start") {
        this.onEvent({
          method: "item/tool/call",
          id: 123,
          params: { tool: "desktop" },
        });
        this.onEvent({
          method: "item/agentMessage/delta",
          params: { threadId: "other", turnId: "turn", delta: "unrelated" },
        });
        setImmediate(() => {
          this.onEvent({
            method: "item/agentMessage/delta",
            params: {
              threadId: "thread",
              turnId: "turn",
              delta: "Synthetic answer",
            },
          });
          this.onEvent({
            method: "turn/completed",
            params: {
              threadId: "thread",
              turn: { id: "turn", status: "completed" },
            },
          });
        });
        return { turn: { id: "turn" } };
      }
    }
    close() {
      closed = true;
    }
  }
  const account = require("node:crypto")
    .createHash("sha256")
    .update("test@example.invalid")
    .digest("hex");
  class Switched extends Transport {
    async request(method, args) {
      if (method === "thread/start") this.changed = true;
      if (this.changed && method === "account/read")
        return {
          account: { type: "chatgpt", email: "another@example.invalid" },
        };
      return super.request(method, args);
    }
  }
  await assert.rejects(
    textTask("Exercise", { Transport: Switched, account }),
    /account changed/,
  );
  await assert.rejects(
    textTask("Exercise", { Transport, account: "changed" }),
    /account changed/,
  );
  assert.equal(
    requests.some(([m]) => m === "turn/start"),
    false,
  );
  assert.equal(
    await textTask("Exercise", { Transport, account }),
    "Synthetic answer",
  );
  const start = requests.find(([method]) => method === "thread/start")[1];
  assert.match(start.baseInstructions, /^You are Opensky\./);
  assert.match(start.baseInstructions, /no tools or live data/);
  assert.doesNotMatch(start.baseInstructions, /Settings >|terminal|Exercise/);
  assert.deepEqual(start.dynamicTools, []);
  assert.deepEqual(start.config.mcp_servers, { private: { enabled: false } });
  assert.equal(start.ephemeral, true);
  assert.equal(start.sandbox, "read-only");
  const turn = requests.find(([method]) => method === "turn/start")[1];
  assert.deepEqual(turn.input, [
    { type: "text", text: "Exercise", text_elements: [] },
  ]);
  assert.equal(closed, true);
  assert.deepEqual(toolReplies, [
    { id: 123, result: { success: false, contentItems: [] } },
  ]);
  await assert.rejects(
    textTask("Exercise", { Transport, account, signal: AbortSignal.abort() }),
    /Cancelled/,
  );
  await assert.rejects(
    textTask("Exercise", {
      Transport,
      account,
      check() {
        throw Error("Permission changed");
      },
    }),
    /Permission changed/,
  );
  assert.equal(
    requests.filter(([method]) => method === "turn/start").length,
    1,
  );
});
