const { languageCode } = require("./languages");
const { pointerMode } = require("./input-guard");

// Settings apply one at a time, as soon as someone changes them. Each has its
// own check, so a window can't store anything else.
const flag = (value) => typeof value === "boolean";
const timings = {
  fast: { frames: 1, arrival: 220, rest: 55, extra: 0 },
  balanced: { frames: 8, arrival: 420, rest: 135, extra: 10 },
  slow: { frames: 16, arrival: 720, rest: 250, extra: 25 },
};
const validSpeed = (value) =>
  typeof value === "string" && Object.hasOwn(timings, value);
function actionPace(config) {
  const name = validSpeed(config.actionSpeed)
    ? config.actionSpeed
    : config.slow === true
      ? "slow"
      : "fast";
  return { name, ...timings[name] };
}
const options = {
  actionSpeed: validSpeed,
  voice: flag,
  autoListen: flag,
  wake: flag,
  localVoice: flag,
  slow: flag,
  shareControls: flag,
  oneWindow: flag,
  automaticUpdates: flag,
  reviewMode: (value) => ["matters", "all", "never"].includes(value),
  speed: (value) => ["", "priority", "ultrafast"].includes(value),
  pointerMode: (value) => value === pointerMode(value),
  language: (value) =>
    typeof value === "string" && languageCode(value) === value,
  preferences: (value) => typeof value === "string" && value.length <= 3000,
  show: (value) => ["bar", "dock", "both"].includes(value),
  setupStep: (value) =>
    typeof value === "string" && /^[a-z]{1,20}$/.test(value),
};
function setOption(config, name, value) {
  if (!Object.hasOwn(options, name) || !options[name](value))
    throw Error("That setting couldn’t be changed.");
  const next = { ...config, [name]: value };
  if (name === "slow") delete next.actionSpeed;
  if (name === "actionSpeed") next.slow = value === "slow";
  // This is their own choice now, so an update leaves it alone.
  if (name === "reviewMode") next.asksLess = true;
  return next;
}
module.exports = { setOption, actionPace };
