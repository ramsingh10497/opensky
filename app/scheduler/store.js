const fs = require("node:fs");
const { saveFile } = require("../save-file");
const { validate } = require("./recurrence");

function check(state) {
  if (
    state?.version !== 1 ||
    typeof state.paused !== "boolean" ||
    !Array.isArray(state.tasks) ||
    !Array.isArray(state.runs) ||
    state.tasks.length > 50 ||
    state.runs.length > 1000
  )
    throw Error("Invalid scheduler store");
  const ids = new Set();
  for (const task of state.tasks) {
    if (
      typeof task.id !== "string" ||
      !task.id ||
      ids.has(task.id) ||
      !Number.isSafeInteger(task.revision) ||
      task.revision < 1 ||
      typeof task.enabled !== "boolean" ||
      typeof task.title !== "string" ||
      !task.title.trim() ||
      task.title.length > 64 ||
      typeof task.prompt !== "string" ||
      !task.prompt.trim() ||
      task.prompt.length > 8000 ||
      typeof task.reminder !== "boolean" ||
      task.provider !== "chatgpt" ||
      (task.account !== null && typeof task.account !== "string") ||
      (task.skill !== null &&
        (task.reminder ||
          typeof task.skill?.id !== "string" ||
          typeof task.skill.name !== "string" ||
          typeof task.skill.trigger !== "string" ||
          typeof task.skill.instructions !== "string" ||
          task.skill.instructions.length > 8000 ||
          typeof task.skill.preview !== "boolean")) ||
      (task.next !== null && !Number.isSafeInteger(task.next))
    )
      throw Error("Invalid scheduled task");
    ids.add(task.id);
    validate(task.rule);
  }
  const runs = new Set();
  for (const run of state.runs) {
    if (
      typeof run.id !== "string" ||
      runs.has(run.id) ||
      typeof run.task !== "string" ||
      !Number.isSafeInteger(run.due) ||
      (run.finished !== undefined && !Number.isSafeInteger(run.finished)) ||
      (run.status === "completed" &&
        (typeof run.result !== "string" || run.result.length > 32768)) ||
      ![
        "claimed",
        "running",
        "completed",
        "failed",
        "missed",
        "cancelled",
        "unknown",
      ].includes(run.status)
    )
      throw Error("Invalid scheduler run");
    runs.add(run.id);
  }
}

class Store {
  constructor(
    file,
    { encode = JSON.stringify, decode = JSON.parse, write = saveFile } = {},
  ) {
    this.file = file;
    this.encode = encode;
    this.write = write;
    this.tail = Promise.resolve();
    try {
      if (fs.statSync(file).size > 32000000)
        throw Error("Scheduler store too large");
      this.state = decode(fs.readFileSync(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.state = { version: 1, paused: false, tasks: [], runs: [] };
    }
    check(this.state);
  }

  snapshot() {
    return structuredClone(this.state);
  }

  transaction(fn) {
    const operation = this.tail.then(() => {
      const draft = this.snapshot();
      const result = fn(draft);
      if (result?.then)
        throw Error("Scheduler transaction must be synchronous");
      check(draft);
      const before = JSON.stringify(this.state);
      if (JSON.stringify(draft) !== before) {
        const data = this.encode(draft);
        if (Buffer.byteLength(data) > 32000000)
          throw Error("Scheduler store too large");
        this.write(this.file, data);
        this.state = structuredClone(draft);
      }
      return structuredClone(result);
    });
    this.tail = operation.catch(() => {});
    return operation;
  }

  recover() {
    return this.transaction((state) => {
      for (const run of state.runs) {
        if (run.status === "running") run.status = "unknown";
        else if (run.status === "claimed") run.status = "cancelled";
      }
    });
  }
}

module.exports = { Store };
