const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Scheduler } = require("../app/scheduler/service");
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
function setup(t, extra = {}) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "scheduler-service-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let clock = 1000000;
  const answers = [];
  const args = {
    file: path.join(directory, "data"),
    storage,
    now: () => clock,
    run: async (prompt) => {
      answers.push(prompt);
      return "Synthetic output";
    },
    ...extra,
  };
  const service = new Scheduler(args);
  t.after(() => service.close());
  return { service, args, answers, time: (value) => (clock = value) };
}
const draft = {
  title: "Example",
  prompt: "Write an exercise",
  rule: { kind: "interval", at: 1000100, every: 900000 },
  consent: true,
};
test("global pause survives restart and does not backfill paused work", async (t) => {
  const f = setup(t);
  await f.service.save(draft);
  await f.service.change(null, "pauseAll");
  const restart = new Scheduler(f.args);
  t.after(() => restart.close());
  f.time(1000100);
  await restart.start();
  assert.equal(restart.list().paused, true);
  await restart.change(null, "resumeAll");
  await restart.timer.wake();
  assert.deepEqual(f.answers, []);
  assert.equal(restart.list().tasks[0].next, 1900100);
});
test("a saved task survives restart and automatically executes with a stored result", async (t) => {
  const f = setup(t);
  await f.service.save(draft);
  f.service.close();
  const restarted = new Scheduler(f.args);
  t.after(() => restarted.close());
  f.time(1000100);
  await restarted.start();
  assert.deepEqual(f.answers, ["Write an exercise"]);
  assert.equal(restarted.list().runs[0].result, "Synthetic output");
  await restarted.timer.wake();
  assert.equal(f.answers.length, 1);
});
test("a disabled skill cannot execute under old consent", async (t) => {
  const skills = [
    {
      name: "Report",
      id: "report-id",
      trigger: "report",
      instructions: "Summary",
      enabled: true,
    },
  ];
  const f = setup(t, { skills: () => skills });
  await f.service.save({ ...draft, prompt: "@Report" });
  skills[0].enabled = false;
  f.time(1000100);
  await f.service.start();
  assert.deepEqual(f.answers, []);
  assert.equal(f.service.list().runs[0].status, "failed");
  assert.equal(f.service.list().runs[0].reason, "skill");
});

test("a scheduled skill runs without interaction and rejects a replacement, edits or removal", async (t) => {
  const original = {
    id: "alpha",
    revision: "one",
    enabled: true,
    name: "Report!",
    trigger: "daily briefing",
    instructions: "Synthetic task",
  };
  let skill = original;
  const f = setup(t, { skills: () => (skill ? [skill] : []) });
  await f.service.save({ ...draft, prompt: '@"Report!"' });
  f.time(1000100);
  await f.service.start();
  assert.deepEqual(f.answers, ["Synthetic task"]);
  for (const [index, change] of [
    { id: "other" },
    { revision: "changed" },
    { name: "Renamed" },
    { instructions: "New instructions" },
    null,
  ].entries()) {
    skill = change ? { ...original, ...change } : null;
    f.time(1000100 + (index + 1) * 900000);
    await f.service.timer.wake();
    assert.equal(f.service.list().runs.at(-1).status, "failed");
  }
  assert.deepEqual(f.answers, ["Synthetic task"]);
});

test("manual execution preserves the next due slot and skipping advances it once", async (t) => {
  const f = setup(t);
  const id = await f.service.save(draft);
  await f.service.start();
  await f.service.change(id, "run", 1);
  await f.service.timer.wake();
  assert.deepEqual(f.answers, [draft.prompt]);
  assert.equal(f.service.list().tasks[0].next, draft.rule.at);
  await f.service.change(id, "skip", 2);
  assert.equal(
    f.service.list().tasks[0].next,
    draft.rule.at + draft.rule.every,
  );
});

test("Skip next leaves the current run intact and survives pause and resume", async (t) => {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const f = setup(t, {
    run: (_, opts) => {
      started.resolve(opts.signal);
      return result.promise;
    },
  });
  const id = await f.service.save(draft);
  f.time(draft.rule.at);
  const running = f.service.start();
  const signal = await started.promise;
  await f.service.change(id, "skip", 1);
  result.resolve("Current answer");
  await running;
  assert.equal(signal.aborted, false);
  assert.equal(f.service.list().runs[0].result, "Current answer");
  await f.service.change(id, "pause", 2);
  await f.service.change(id, "resume", 3);
  assert.equal(
    f.service.list().tasks[0].next,
    draft.rule.at + 2 * draft.rule.every,
  );
});

test("resume cannot resurrect a skipped one-time schedule", async (t) => {
  const f = setup(t);
  const id = await f.service.save({
    ...draft,
    rule: { kind: "once", at: draft.rule.at },
  });
  await f.service.change(id, "skip", 1);
  await f.service.change(id, "pause", 2);
  await f.service.change(id, "resume", 3);
  assert.equal(f.service.list().tasks[0].next, null);
});

test("deletion aborts a pending provider and a late result stays deleted", async (t) => {
  const started = Promise.withResolvers(),
    result = Promise.withResolvers();
  const f = setup(t, {
    run: (_, opts) => {
      started.resolve(opts.signal);
      return result.promise;
    },
  });
  const id = await f.service.save(draft);
  f.time(draft.rule.at);
  const running = f.service.start();
  const signal = await started.promise;
  await f.service.change(id, "delete", 1);
  assert.equal(signal.aborted, true);
  result.resolve("Late answer");
  await running;
  assert.deepEqual(f.service.list().runs, []);
});

test("local reminders deliver after sleep without accessing a provider", async (t) => {
  const f = setup(t, { provider: () => null });
  await f.service.save({
    ...draft,
    rule: { kind: "once", at: draft.rule.at },
    reminder: true,
  });
  f.time(draft.rule.at + 86400000);
  await f.service.start();
  assert.deepEqual(f.answers, []);
  assert.equal(f.service.list().runs[0].result, draft.prompt);
});
test("pause, resume, edit and deletion preserve revision checks", async (t) => {
  const f = setup(t),
    id = await f.service.save(draft);
  await f.service.change(id, "pause", 1);
  await assert.rejects(f.service.change(id, "delete", 1), /changed/);
  f.time(1000100);
  await f.service.start();
  assert.equal(f.answers.length, 0);
  await f.service.change(id, "resume", 2);
  assert.equal(f.service.list().tasks[0].next, 1900100);
  await f.service.save({ ...draft, id, revision: 3, prompt: "Edited" });
  await f.service.change(id, "delete", 4);
  assert.equal(f.service.list().tasks.length, 0);
});
test("missing consent and insecure storage cannot create tasks", async (t) => {
  const f = setup(t);
  await assert.rejects(f.service.save({ ...draft, consent: false }));
  assert.throws(
    () =>
      new Scheduler({
        ...f.args,
        storage: { isEncryptionAvailable: () => false },
      }),
  );
  assert.equal(f.service.list().tasks.length, 0);
});

test("editing a paused task cannot reactivate its provider", async (t) => {
  const f = setup(t);
  const id = await f.service.save(draft);
  await f.service.change(id, "pause", 1);
  await f.service.save({ ...draft, id, revision: 2, prompt: "Edited" });
  f.time(draft.rule.at);
  await f.service.start();
  assert.equal(f.service.list().tasks[0].enabled, false);
  assert.deepEqual(f.answers, []);
});

test("a delayed queue rechecks the grace period before each provider call", async (t) => {
  const calls = [];
  const f = setup(t, {
    run: async (prompt) => {
      calls.push(prompt);
      f.time(draft.rule.at + 900001);
      return "Result";
    },
  });
  await f.service.save(draft);
  await f.service.save({ ...draft, prompt: "Delayed" });
  f.time(draft.rule.at);
  await f.service.start();
  assert.deepEqual(calls, [draft.prompt]);
  assert.equal(f.service.list().runs.at(-1).status, "missed");
});

test("calendar drafts dispatch and advance automatically even with no notifications", async (t) => {
  for (const [kind, day] of [
    ["daily"],
    ["weekdays"],
    ["weekly", 1],
    ["monthly", 28],
  ]) {
    const f = setup(t, {
      notify() {
        throw Error("notifications denied");
      },
    });
    const now = Date.parse("2026-12-28T09:00Z");
    f.time(now - 1000);
    const input = {
      ...draft,
      rule: { kind, day, zone: "UTC", time: "09:00", at: 0 },
    };
    const { dates } = f.service.preview(input);
    assert.equal(dates[0], now);
    await f.service.save(input);
    f.time(now);
    await f.service.start();
    await f.service.timer.wake();
    assert.deepEqual(f.answers, [draft.prompt]);
    assert.equal(f.service.list().tasks[0].next, dates[1]);
    f.service.close();
  }
});

test("an unavailable provider or changed skill preview cannot send data", async (t) => {
  const skill = {
    id: "id",
    revision: "rev",
    name: "Draft",
    trigger: "report",
    instructions: "Synthetic",
    enabled: true,
  };
  let provider = "chatgpt";
  const f = setup(t, { skills: () => [skill], provider: () => provider });
  await f.service.save({ ...draft, prompt: "@Draft" });
  provider = "local";
  f.time(draft.rule.at);
  await f.service.start();
  provider = "chatgpt";
  skill.preview = true;
  f.time(draft.rule.at + draft.rule.every);
  await f.service.timer.wake();
  assert.deepEqual(f.answers, []);
});
