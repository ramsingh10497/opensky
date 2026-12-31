const test = require("node:test");
const assert = require("node:assert/strict");
const { setOption, actionPace } = require("../app/options");
const { typeWindowsText } = require("../app/input-guard");

test("action speed preserves existing settings and is independent of model speed", () => {
  assert.equal(actionPace({}).name, "fast");
  assert.equal(actionPace({ slow: true }).name, "slow");
  const next = setOption(
    { slow: true, speed: "priority" },
    "actionSpeed",
    "balanced",
  );
  assert.equal(actionPace(JSON.parse(JSON.stringify(next))).name, "balanced");
  assert.equal(next.speed, "priority");
  assert.equal(actionPace(setOption(next, "slow", false)).name, "fast");
  assert.equal(actionPace({ actionSpeed: "constructor" }).name, "fast");
  for (const value of ["priority", "__proto__", true, 1, ["fast"], null])
    assert.throws(() => setOption({}, "actionSpeed", value));
});
test("each action pace waits for the pointer and rechecks focus between characters", async () => {
  for (const [name, frames, arrival, rest, gap] of [
    ["fast", 1, 220, 55, 15],
    ["balanced", 8, 420, 135, 25],
    ["slow", 16, 720, 250, 40],
  ]) {
    const pace = actionPace({ actionSpeed: name });
    assert.deepEqual(
      [pace.frames, pace.arrival, pace.rest],
      [frames, arrival, rest],
    );
    let target = 1n;
    const events = [];
    await assert.rejects(
      typeWindowsText(
        "ab",
        { active: () => target, type: (c) => events.push(c) },
        () => {},
        (ms) => {
          events.push(ms);
          target = 2n;
        },
        1n,
        pace.extra,
      ),
      /target changed/,
    );
    assert.deepEqual(events, ["a", gap]);
  }
});
