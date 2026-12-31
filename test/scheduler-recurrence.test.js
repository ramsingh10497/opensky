const test = require("node:test");
const assert = require("node:assert/strict");
const { next, latest } = require("../app/scheduler/recurrence");
test("month-end skips February and weekdays skip weekends", () => {
  const monthly = {
    kind: "monthly",
    time: "10:00",
    zone: "UTC",
    at: 0,
    day: 31,
  };
  assert.equal(
    next(monthly, Date.parse("2028-01-31T10:00Z")),
    Date.parse("2028-03-31T10:00Z"),
  );
  assert.equal(
    next({ ...monthly, kind: "weekdays" }, Date.parse("2026-12-25T10:00Z")),
    Date.parse("2026-12-28T10:00Z"),
  );
});

test("calendar runs follow the named zone across daylight saving changes", () => {
  const rule = {
    kind: "daily",
    at: 0,
    time: "02:30",
    zone: "America/New_York",
  };
  assert.equal(
    new Date(next(rule, Date.parse("2026-03-08T00:00:00Z"))).toISOString(),
    "2026-03-08T07:30:00.000Z",
  );
  const repeated = { ...rule, time: "01:30" };
  const first = next(repeated, Date.parse("2026-11-01T00:00:00Z"));
  assert.equal(new Date(first).toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(
    new Date(next(repeated, first)).toISOString(),
    "2026-11-02T06:30:00.000Z",
  );
  assert.equal(latest(repeated, Date.parse("2026-11-01T06:45:00Z")), first);
});
test("weekly schedules respect the chosen day and never drift after a delay", () => {
  const rule = {
    kind: "weekly",
    at: 0,
    time: "09:00",
    zone: "Asia/Kolkata",
    day: 1,
  };
  const monday = Date.parse("2026-12-28T03:30:00Z");
  assert.equal(next(rule, monday - 1), monday);
  assert.equal(next(rule, monday), monday + 7 * 86400000);
  assert.equal(latest(rule, monday + 2 * 86400000), monday);
});

test("one-time tasks have one occurrence and no repeat after it", () => {
  const rule = { kind: "once", at: 1000000 };
  assert.equal(next(rule, 999999), 1000000);
  assert.equal(latest(rule, 999999), null);
  assert.equal(next(rule, 1000000), null);
  assert.equal(latest(rule, 1000001), 1000000);
});

test("intervals retain their anchor through delays and large missed periods", () => {
  const rule = { kind: "interval", at: 1000000, every: 900000 };
  assert.equal(next(rule, 1000001), 1900000);
  assert.equal(next(rule, 1900000), 2800000);
  const delayed = rule.at + rule.every * 1000000 + 123;
  assert.equal(latest(rule, delayed), delayed - 123);
  assert.equal(next(rule, delayed), delayed - 123 + rule.every);
  assert.equal(next(rule, 0), rule.at);
});

test("invalid or overflowing recurrence never produces a due occurrence", () => {
  for (const rule of [
    null,
    { kind: "once", at: NaN },
    { kind: "once", at: -1 },
    { kind: "interval", at: 0, every: 0 },
    { kind: "interval", at: 0, every: 899999 },
    { kind: "daily", at: 0 },
  ])
    assert.throws(() => next(rule, 0));
  assert.throws(() => next({ kind: "once", at: 0 }, Infinity));
  assert.throws(() =>
    next({ kind: "interval", at: 0, every: 900000 }, Number.MAX_SAFE_INTEGER),
  );
});
