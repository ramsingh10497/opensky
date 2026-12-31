const calendarKinds = new Set(["daily", "weekdays", "weekly", "monthly"]);
function validate(rule) {
  if (
    !rule ||
    !Number.isSafeInteger(rule.at) ||
    rule.at < 0 ||
    rule.at > 253402300799999
  )
    throw Error("Invalid schedule anchor");
  if (
    Object.keys(rule).some(
      (key) => !["kind", "at", "zone", "time", "day", "every"].includes(key),
    ) ||
    (rule.zone !== undefined &&
      (typeof rule.zone !== "string" ||
        !rule.zone ||
        rule.zone.length > 128)) ||
    (rule.time !== undefined &&
      (typeof rule.time !== "string" || rule.time.length !== 5)) ||
    (rule.day !== undefined && !Number.isInteger(rule.day)) ||
    (rule.every !== undefined && !Number.isSafeInteger(rule.every))
  )
    throw Error("Invalid schedule details");
  if (rule.kind === "once") return;
  if (calendarKinds.has(rule.kind)) {
    if (
      typeof rule.time !== "string" ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(rule.time) ||
      (rule.kind === "monthly" &&
        (!Number.isInteger(rule.day) || rule.day < 1 || rule.day > 31)) ||
      (rule.kind === "weekly" &&
        (!Number.isInteger(rule.day) || rule.day < 0 || rule.day > 6))
    )
      throw Error("Invalid calendar schedule");
    new Intl.DateTimeFormat("en-US", { timeZone: rule.zone }).format(0);
    if (typeof rule.zone !== "string")
      throw Error("Missing schedule time zone");
    return;
  }
  if (
    rule.kind !== "interval" ||
    !Number.isSafeInteger(rule.every) ||
    rule.every < 900000 ||
    rule.every > 366 * 86400000
  )
    throw Error("Invalid schedule interval");
}

function next(rule, after) {
  validate(rule);
  if (!Number.isSafeInteger(after)) throw Error("Invalid schedule clock");
  if (calendarKinds.has(rule.kind))
    return calendar(rule, Math.max(after, rule.at - 1), 1);
  if (after < rule.at) return rule.at;
  if (rule.kind === "once") return null;
  const value =
    rule.at + (Math.floor((after - rule.at) / rule.every) + 1) * rule.every;
  if (!Number.isSafeInteger(value)) throw Error("Schedule exceeds clock range");
  return value;
}

function latest(rule, now) {
  validate(rule);
  if (!Number.isSafeInteger(now)) throw Error("Invalid schedule clock");
  if (now < rule.at) return null;
  if (calendarKinds.has(rule.kind)) return calendar(rule, now, -1);
  if (rule.kind === "once") return rule.at;
  return rule.at + Math.floor((now - rule.at) / rule.every) * rule.every;
}

function calendar(rule, time, direction) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: rule.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = (value) =>
    Object.fromEntries(
      fmt
        .formatToParts(value)
        .filter((x) => x.type !== "literal")
        .map((x) => [x.type, Number(x.value)]),
    );
  const stamp = (p) =>
    Date.UTC(
      p.year,
      p.month - 1,
      p.day,
      p.hour || 0,
      p.minute || 0,
      p.second || 0,
    );
  const p = parts(time);
  const day = Date.UTC(p.year, p.month - 1, p.day);
  const [hour, minute] = rule.time.split(":").map(Number);
  for (let n = 0; n < 64; n++) {
    const date = new Date(day + n * direction * 86400000);
    if (rule.kind === "weekly" && date.getUTCDay() !== rule.day) continue;
    if (rule.kind === "weekdays" && [0, 6].includes(date.getUTCDay())) continue;
    if (rule.kind === "monthly" && date.getUTCDate() !== rule.day) continue;
    const local = date.getTime() + hour * 3600000 + minute * 60000;
    // Offsets on either side also cover a DST gap or repeated wall time.
    const offsets = [-86400000, 0, 86400000].map((delta) => {
      const instant = local + delta;
      return stamp(parts(instant)) - instant;
    });
    const candidates = [
      ...new Set(offsets.map((offset) => local - offset)),
    ].sort((a, b) => a - b);
    const exact = candidates.filter((value) => stamp(parts(value)) === local);
    const value = exact.length
      ? exact[0]
      : candidates
          .filter((value) => stamp(parts(value)) > local)
          .sort((a, b) => stamp(parts(a)) - stamp(parts(b)))[0];
    if (value >= rule.at && (direction === 1 ? value > time : value <= time))
      return value;
  }
  return null;
}

module.exports = { validate, next, latest };
