// Own one timer. Startup and resume reconcile against the durable cursor.
// Notifications, renderers and provider callbacks never advance time.
class SchedulerTimer {
  constructor({
    dispatcher,
    store,
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    onError = () => {},
  }) {
    Object.assign(this, {
      dispatcher,
      store,
      now,
      setTimer,
      clearTimer,
      onError,
    });
    this.active = false;
    this.timer = null;
    this.generation = 0;
  }
  start() {
    if (this.active) return;
    this.active = true;
    return this.wake();
  }
  stop() {
    this.active = false;
    this.generation++;
    this.clearTimer(this.timer);
    this.timer = null;
  }
  async wake() {
    if (!this.active) return;
    const generation = ++this.generation;
    this.clearTimer(this.timer);
    this.timer = null;
    let failed = false;
    try {
      await this.dispatcher.reconcile();
    } catch {
      failed = true;
      this.onError("scheduler-unavailable");
    }
    if (!this.active || generation !== this.generation) return;
    let delay = 60000;
    const state = this.store.snapshot();
    if (!state.paused)
      for (const task of state.tasks) {
        if (task.enabled && task.next !== null)
          delay = Math.min(delay, Math.max(1000, task.next - this.now()));
      }
    if (
      !state.paused &&
      state.runs?.some((r) => r.manual && r.status === "claimed")
    )
      delay = 1000;
    this.timer = this.setTimer(() => this.wake(), failed ? 60000 : delay);
    this.timer?.unref?.();
  }
}
module.exports = { SchedulerTimer };
