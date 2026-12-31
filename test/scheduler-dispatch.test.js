const test = require("node:test");
const assert = require("node:assert/strict");
const { Dispatcher } = require("../app/scheduler/dispatch");

function fixture(run) {
  let state = {
    tasks: [
      {
        id: "task",
        revision: 1,
        enabled: true,
        next: 1000000,
        rule: { kind: "interval", at: 1000000, every: 900000 },
      },
    ],
    runs: [],
  };
  const store = {
    transaction: async (fn) => {
      const draft = structuredClone(state);
      const result = fn(draft);
      state = draft;
      return result;
    },
  };
  return {
    store,
    state: () => state,
    worker: () => new Dispatcher({ store, run, now: () => 1000000 }),
  };
}

test("a due task automatically runs once across concurrent ticks and restart", async () => {
  let calls = 0;
  const f = fixture(async () => {
    calls++;
    return "synthetic result";
  });
  const worker = f.worker();
  await Promise.all([worker.reconcile(), worker.reconcile()]);
  await f.worker().reconcile();
  assert.equal(calls, 1);
  assert.equal(f.state().runs[0].result, "synthetic result");
  assert.equal(f.state().tasks[0].next, 1900000);
});

test("failed durable claim prevents external dispatch", async () => {
  let calls = 0;
  const worker = new Dispatcher({
    store: {
      transaction: async () => {
        throw Error("disk full");
      },
    },
    run: async () => calls++,
  });
  await assert.rejects(worker.reconcile(), /disk full/);
  assert.equal(calls, 0);
});

test("pause prevents claims and provider failure is recorded without retry", async () => {
  let calls = 0;
  const f = fixture(async () => {
    calls++;
    throw Error("private provider details");
  });
  await f.store.transaction((s) => (s.paused = true));
  await f.worker().reconcile();
  assert.equal(calls, 0);
  await f.store.transaction((s) => (s.paused = false));
  await f.worker().reconcile();
  await f.worker().reconcile();
  assert.equal(calls, 1);
  assert.equal(f.state().runs[0].status, "failed");
  assert.doesNotMatch(JSON.stringify(f.state()), /private provider/);
});
