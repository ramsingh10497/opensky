const test = require("node:test");
const assert = require("node:assert/strict");
const { scheduleCommand } = require("../app/scheduler/command");

test("schedule commands only create local drafts and keep skill punctuation", () => {
  assert.deepEqual(scheduleCommand("Show schedules."), {
    create: false,
    text: "",
  });
  assert.equal(scheduleCommand("Check my schedule"), undefined);
  assert.deepEqual(scheduleCommand("Schedule every Monday at 9 am @Report!"), {
    create: true,
    text: "@Report!",
    rule: { kind: "weekly", day: 1, time: "09:00" },
  });
  assert.equal(
    scheduleCommand("Schedule weekdays at 12:30 pm write a note").rule.time,
    "12:30",
  );
  assert.equal(
    scheduleCommand("Schedule every day at 12 am write a note").rule.time,
    "00:00",
  );
  assert.equal(
    scheduleCommand("Schedule daily at 20:00 write a note").rule.time,
    "20:00",
  );
  assert.equal(
    scheduleCommand("Schedule every 2 hours write a note").rule.every,
    7200000,
  );
  assert.equal(
    scheduleCommand("Schedule every 15 minutes write a note").rule.every,
    900000,
  );
});

test("uncertain times never drop user text or choose AM or PM", () => {
  for (const text of [
    "every 2 minutes test",
    "every Tuesday at 9 test",
    "daily at 13 pm test",
    "every month at 12:30 test",
    "weekdays at 25:00 test",
  ])
    assert.deepEqual(scheduleCommand("Schedule " + text), {
      create: true,
      text,
    });
});
