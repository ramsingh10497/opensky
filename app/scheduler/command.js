// Only recognize an explicit local scheduling command. Everything becomes
// an editable draft. Unknown or ambiguous times stay in the original text.
const days = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
function scheduleCommand(input) {
  const line = input.trim();
  if (/^(?:(?:list |show )?schedules)[.!?]?$/i.test(line))
    return { create: false, text: "" };
  if (/^new schedule[.!?]?$/i.test(line)) return { create: true, text: "" };
  const match = /^schedule(?:\s+(.+))?$/i.exec(line);
  if (!match) return;
  const text = match[1] || "";
  const draft = { create: true, text };
  const interval = /^every (\d+) (minutes?|hours?)[:,]?\s+(.+)$/i.exec(text);
  if (interval) {
    const minutes = Number(interval[1]) * (/^hour/i.test(interval[2]) ? 60 : 1);
    if (minutes >= 15 && minutes <= 527040)
      return {
        create: true,
        text: interval[3],
        rule: { kind: "interval", every: minutes * 60000 },
      };
    return draft;
  }
  const calendar =
    /^(daily|weekdays|every (?:day|weekday|[a-z]+)) at (\d{1,2})(?::([0-5]\d))?(?:\s*(am|pm)\b)?[:,]?\s+(.+)$/i.exec(
      text,
    );
  if (!calendar) return draft;
  const [, period, raw, minute, meridiem, prompt] = calendar;
  let hour = Number(raw);
  if (meridiem) {
    if (hour < 1 || hour > 12) return draft;
    hour = (hour % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0);
  } else if (!minute || raw.length !== 2 || hour > 23) return draft;
  const time = String(hour).padStart(2, "0") + ":" + (minute || "00");
  const name = period.toLowerCase().replace(/^every /, "");
  const day = days.indexOf(name);
  if (day >= 0)
    return { create: true, text: prompt, rule: { kind: "weekly", day, time } };
  if (!["day", "daily", "weekday", "weekdays"].includes(name)) return draft;
  return {
    create: true,
    text: prompt,
    rule: { kind: name.startsWith("weekday") ? "weekdays" : "daily", time },
  };
}
module.exports = { scheduleCommand };
