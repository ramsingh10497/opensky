const { randomUUID } = require("node:crypto");
const { Store } = require("./store");
const { Dispatcher } = require("./dispatch");
const { SchedulerTimer } = require("./timer");
const { validate, next } = require("./recurrence");

class Scheduler {
  constructor({
    file,
    storage,
    run,
    now = Date.now,
    provider = () => "chatgpt",
    skills = () => [],
    notify = () => {},
  }) {
    if (
      !storage.isEncryptionAvailable() ||
      storage.getSelectedStorageBackend?.() === "basic_text"
    )
      throw Error("Secure schedule storage is unavailable");
    this.now = now;
    this.provider = provider;
    this.skills = skills;
    this.controllers = new Map();
    this.store = new Store(file, {
      encode: (state) =>
        storage.encryptString(JSON.stringify(state)).toString("base64"),
      decode: (text) =>
        JSON.parse(storage.decryptString(Buffer.from(text, "base64"))),
    });
    this.dispatcher = new Dispatcher({
      store: this.store,
      now,
      notify,
      run: async (task) => {
        if (!this.timer.active) throw Error("Cancelled");
        if (task.reminder) return task.prompt;
        const check = () => {
          if (!this.timer.active || this.provider() !== task.provider)
            throw Error("Scheduled provider changed");
          if (!task.skill) return;
          const current = this.skills().find(
            (skill) => skill.id && skill.id === task.skill.id,
          );
          if (
            !current?.enabled ||
            current.name !== task.skill.name ||
            !!current.preview !== task.skill.preview ||
            current.revision !== task.skill.revision ||
            current.instructions !== task.skill.instructions ||
            current.trigger !== task.skill.trigger
          )
            throw Error("Scheduled skill changed");
        };
        check();
        const controller = new AbortController();
        this.controllers.set(task.id, controller);
        try {
          return await run(task.skill?.instructions ?? task.prompt, {
            signal: controller.signal,
            account: task.account,
            check,
          });
        } finally {
          this.controllers.delete(task.id);
        }
      },
    });
    this.timer = new SchedulerTimer({
      store: this.store,
      dispatcher: this.dispatcher,
      now,
      onError: () => {
        this.error = true;
      },
    });
  }
  async start() {
    if (this.timer.active) return;
    const generation = this.timer.generation;
    try {
      await this.store.recover();
    } catch (error) {
      this.error = true;
      throw error;
    }
    if (this.timer.generation !== generation) return;
    await this.timer.start();
  }
  close() {
    this.timer.stop();
    for (const controller of this.controllers.values()) controller.abort();
  }
  list() {
    const state = this.store.snapshot();
    for (const task of state.tasks) {
      delete task.account;
      delete task.skill;
    }
    return { ...state, error: !!this.error };
  }
  preview(input) {
    if (this.error && !this.timer.active)
      throw Error("Couldn’t load schedules.");
    validate(input.rule);
    if (
      typeof input.title !== "string" ||
      !input.title.trim() ||
      input.title.length > 64 ||
      input.prompt?.length > 8000 ||
      typeof input.prompt !== "string" ||
      !input.prompt.trim()
    )
      throw Error("Check schedule details and ChatGPT connection");
    const dates = [];
    let at = this.now() - 1;
    for (let i = 0; i < 3; i++) {
      at = next(input.rule, at);
      if (at === null) break;
      dates.push(at);
    }
    if (!dates.length) throw Error("Choose a future schedule");
    const skill = input.reminder ? null : this.resolveSkill(input.prompt);
    return { dates, skill };
  }
  resolveSkill(prompt) {
    if (!prompt.trim().startsWith("@")) return;
    const raw = prompt.trim().slice(1);
    const name = raw.startsWith('"') ? JSON.parse(raw) : raw;
    if (typeof name !== "string") throw Error("Choose an enabled saved skill");
    const skill = this.skills().find(
      (s) => s.name.toLowerCase() === name.toLowerCase() && s.enabled,
    );
    if (!skill) throw Error("Choose an enabled saved skill");
    return {
      id: skill.id,
      revision: skill.revision,
      name: skill.name,
      preview: !!skill.preview,
      trigger: skill.trigger,
      instructions: skill.instructions,
    };
  }
  async save(input) {
    if (
      !input ||
      typeof input.title !== "string" ||
      !input.title.trim() ||
      input.title.length > 64 ||
      typeof input.prompt !== "string" ||
      !input.prompt.trim() ||
      input.prompt.length > 8000 ||
      input.consent !== true ||
      (input.reminder !== true && this.provider() !== "chatgpt")
    )
      throw Error("Check schedule details and ChatGPT connection");
    validate(input.rule);
    const skill =
      input.reminder === true ? null : this.resolveSkill(input.prompt);
    const due = next(input.rule, this.now() - 1);
    if (due === null) throw Error("Choose a future schedule");
    const id = input.id || randomUUID();
    await this.store.transaction((state) => {
      const old = state.tasks.find((t) => t.id === id);
      if (input.id && (!old || old.revision !== input.revision))
        throw Error("Schedule changed. Open it again.");
      if (!old && state.tasks.length >= 50)
        throw Error("Schedule limit reached");
      for (const run of state.runs)
        if (run.task === id && ["claimed", "running"].includes(run.status))
          run.status = "cancelled";
      const task = {
        id,
        revision: (old?.revision || 0) + 1,
        title: input.title.trim(),
        prompt: input.prompt.trim(),
        provider: "chatgpt",
        account: input.account || null,
        reminder: input.reminder === true,
        skill: skill || null,
        enabled: old?.enabled ?? true,
        next: due,
        rule: structuredClone(input.rule),
      };
      if (old) Object.assign(old, task);
      else state.tasks.push(task);
    });
    this.controllers.get(id)?.abort();
    void this.timer.wake();
    return id;
  }
  async change(id, action, revision) {
    if (id === null && ["pauseAll", "resumeAll"].includes(action)) {
      const paused = action === "pauseAll";
      await this.store.transaction((state) => {
        if (state.paused === paused) return;
        state.paused = paused;
        if (paused) {
          for (const run of state.runs)
            if (["claimed", "running"].includes(run.status))
              run.status = "cancelled";
        } else {
          for (const task of state.tasks)
            if (task.enabled && task.next !== null && task.next <= this.now())
              task.next = next(task.rule, this.now());
        }
      });
      if (paused)
        for (const controller of this.controllers.values()) controller.abort();
      void this.timer.wake();
      return;
    }
    if (
      !["pause", "resume", "delete", "skip", "cancel", "run"].includes(action)
    )
      throw Error("Invalid schedule action");
    await this.store.transaction((state) => {
      const task = state.tasks.find((t) => t.id === id);
      if (!task || task.revision !== revision)
        throw Error("Schedule changed. Open it again.");
      if (
        action === "run" &&
        (!task.enabled ||
          state.paused ||
          state.runs.some(
            (r) => r.task === id && ["claimed", "running"].includes(r.status),
          ))
      )
        throw Error("Task paused or busy");
      if (action === "skip") {
        if (task.next === null) throw Error("Schedule changed. Open it again.");
        task.next = next(task.rule, task.next);
        task.revision++;
        // Already claimed work belongs to the current occurrence.
        for (const run of state.runs)
          if (
            run.task === id &&
            run.status === "claimed" &&
            run.revision === revision
          )
            run.revision = task.revision;
        return;
      }
      for (const run of state.runs)
        if (run.task === id && ["claimed", "running"].includes(run.status))
          run.status = "cancelled";
      if (action === "delete") {
        state.tasks = state.tasks.filter((t) => t !== task);
        state.runs = state.runs.filter((r) => r.task !== id);
      } else if (action === "pause") task.enabled = false;
      else if (action === "resume") {
        task.enabled = true;
        if (task.next !== null && task.next <= this.now())
          task.next = next(task.rule, this.now());
      } else if (action === "run") {
        state.runs.push({
          id: randomUUID(),
          task: id,
          revision: task.revision + 1,
          due: this.now(),
          status: "claimed",
          manual: true,
        });
      }
      task.revision++;
    });
    if (action !== "skip") this.controllers.get(id)?.abort();
    void this.timer.wake();
  }
}
module.exports = { Scheduler };
