const test = require("node:test");
const assert = require("node:assert/strict");
const { SchedulerTimer } = require("../app/scheduler/timer");

test("scheduler starts work without input and maintains only one timer", async () => {
  let calls = 0,
    id = 0;
  const timers = new Map();
  const timer = new SchedulerTimer({
    dispatcher: {
      reconcile: async () => {
        calls++;
      },
    },
    store: {
      snapshot: () => ({
        paused: false,
        tasks: [{ enabled: true, next: 5000 }],
      }),
    },
    now: () => 1000,
    setTimer: (fn, delay) => {
      timers.set(++id, { fn, delay });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
  });
  await timer.start();
  assert.equal(calls, 1);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].delay, 4000);
  await Promise.all([timer.wake(), timer.wake()]);
  assert.equal(timers.size, 1);
  timer.stop();
  assert.equal(timers.size, 0);
  await timer.wake();
  assert.equal(calls, 3);
});
test("stopping during reconciliation prevents a late timer from restarting", async () => {
  let resolve,
    armed = 0;
  const timer = new SchedulerTimer({
    dispatcher: { reconcile: () => new Promise((r) => (resolve = r)) },
    store: { snapshot: () => ({ paused: true, tasks: [] }) },
    setTimer: () => armed++,
    clearTimer: () => {},
  });
  const started = timer.start();
  timer.stop();
  resolve();
  await started;
  assert.equal(armed, 0);
});
