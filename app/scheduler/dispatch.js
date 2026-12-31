const { next, latest } = require("./recurrence");
const grace = 15 * 60000;
function prune(state, now) {
  let kept = 0;
  state.runs = state.runs
    .reverse()
    .filter(
      (run) =>
        ["running", "claimed"].includes(run.status) ||
        (now - (run.finished ?? run.due) <= 30 * 86400000 && ++kept <= 200),
    )
    .reverse();
}

// Store transactions must finish durably before resolving. The caller owns
// the timer and supplies an isolated runner, never the interactive command bar.
class Dispatcher {
  constructor({ store, run, now = Date.now, notify = () => {} }) {
    this.notify = notify;
    this.store = store;
    this.run = run;
    this.now = now;
    this.pending = null;
  }

  reconcile() {
    if (this.pending) return this.pending;
    this.pending = this.dispatch().finally(() => (this.pending = null));
    return this.pending;
  }

  async dispatch() {
    const now = this.now();
    const claims = await this.store.transaction((state) => {
      const claimed = state.runs
        .filter((run) => run.status === "claimed")
        .map((run) => run.id);
      prune(state, now);
      if (state.paused) return [];
      for (const task of state.tasks) {
        if (!task.enabled || task.next === null || task.next > now) continue;
        const due = latest(task.rule, now);
        if (due === null || due < task.next) continue;
        const id = task.id + "/" + task.revision + "/" + due;
        task.next = next(task.rule, now);
        if (state.runs.some((run) => run.id === id)) continue;
        const run = {
          id,
          task: task.id,
          revision: task.revision,
          due,
          status: "claimed",
        };
        state.runs.push(run);
        claimed.push(id);
      }
      return claimed;
    });
    for (const id of claims) {
      const task = await this.store.transaction((state) => {
        const record = state.runs.find((run) => run.id === id);
        if (!record || record.status !== "claimed") return null;
        const task = state.tasks.find((task) => task.id === record.task);
        if (
          state.paused ||
          !task?.enabled ||
          task.revision !== record.revision
        ) {
          record.status = "cancelled";
          return null;
        }
        if (
          !task.reminder &&
          !record.manual &&
          this.now() - record.due > grace
        ) {
          record.status = "missed";
          record.finished = this.now();
          prune(state, record.finished);
          return "missed";
        }
        record.status = "running";
        return structuredClone(task);
      });
      if (!task) continue;
      if (task === "missed") {
        this.deliver("missed");
        continue;
      }
      let result, status, reason;
      try {
        result = await this.run(task);
        if (
          typeof result !== "string" ||
          !result.trim() ||
          result.length > 32768
        )
          throw Error("Invalid scheduled result");
        status = "completed";
      } catch (error) {
        status = "failed";
        // Only fixed categories may leave the main process. Provider details
        // may include paths, account addresses or private server responses.
        reason =
          error?.message === "Scheduled skill changed"
            ? "skill"
            : [
                  "Scheduled account changed",
                  "Scheduled provider changed",
                  "ChatGPT sign-in required",
                ].includes(error?.message)
              ? "connection"
              : "provider";
      }
      const committed = await this.store.transaction((state) => {
        const record = state.runs.find((run) => run.id === id);
        if (!record || record.status !== "running") return;
        record.status = status;
        record.finished = this.now();
        if (status === "completed") record.result = result;
        else record.reason = reason;
        prune(state, record.finished);
        return true;
      });
      if (committed) this.deliver(status);
    }
  }
  deliver(status) {
    try {
      this.notify(status);
    } catch {
      // Notification availability must not affect later runs.
    }
  }
}

module.exports = { Dispatcher };
