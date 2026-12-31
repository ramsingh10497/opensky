const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Store } = require("../app/scheduler/store");

function file(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "state");
}
test("scheduler persistence serializes concurrent edits and reloads", async (t) => {
  const name = file(t),
    store = new Store(name);
  await Promise.all([
    store.transaction((s) => {
      s.paused = true;
    }),
    store.transaction((s) => {
      assert.equal(s.paused, true);
    }),
  ]);
  assert.equal(new Store(name).snapshot().paused, true);
  const copy = store.snapshot();
  copy.paused = false;
  assert.equal(store.snapshot().paused, true);
});
test("scheduler failed writes preserve committed state and permit recovery", async (t) => {
  const name = file(t);
  let fail = true;
  const store = new Store(name, {
    write: (file, data) => {
      if (fail) throw Error("disk");
      fs.writeFileSync(file, data);
    },
  });
  await assert.rejects(
    store.transaction((s) => {
      s.paused = true;
    }),
    /disk/,
  );
  assert.equal(store.snapshot().paused, false);
  fail = false;
  await store.transaction((s) => {
    s.paused = true;
  });
  assert.equal(new Store(name).snapshot().paused, true);
});
test("scheduler corruption remains untouched", (t) => {
  const name = file(t);
  fs.writeFileSync(name, "broken");
  assert.throws(() => new Store(name));
  assert.equal(fs.readFileSync(name, "utf8"), "broken");
});

test("invalid task payloads never reach the runner or overwrite the snapshot", (t) => {
  const name = file(t);
  const task = {
    id: "x",
    revision: 1,
    enabled: true,
    next: 100,
    rule: { kind: "once", at: 100 },
  };
  const raw = JSON.stringify({
    version: 1,
    paused: false,
    tasks: [task],
    runs: [],
  });
  fs.writeFileSync(name, raw);
  assert.throws(() => new Store(name));
  assert.equal(fs.readFileSync(name, "utf8"), raw);
});
test("restart never retries an uncertain dispatch", async (t) => {
  const name = file(t),
    store = new Store(name);
  await store.transaction((s) => {
    s.runs.push({ id: "run", task: "task", due: 0, status: "running" });
  });
  const restarted = new Store(name);
  await restarted.recover();
  assert.equal(restarted.snapshot().runs[0].status, "unknown");
});
