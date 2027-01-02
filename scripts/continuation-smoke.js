// node scripts/continuation-smoke.js
// Drive the actual command bar, main process, ChatGPT turn and desktop guard.
// A synthetic transport and page counter replace the network and OS input.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
if (!process.versions.electron) {
  const root = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "opensky-continuation-"),
  );
  try {
    const child = require("node:child_process").spawnSync(
      process.execPath,
      [path.join(__dirname, "start.js"), __filename, root],
      { stdio: "inherit" },
    );
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return;
}
const { app, BrowserWindow, ipcMain } = require("electron");
const root = process.argv.at(-1);
assert.match(path.basename(root), /^opensky-continuation-/);
app.setPath("userData", root);
fs.writeFileSync(
  path.join(root, "preferences.json"),
  JSON.stringify({
    onboarded: true,
    provider: "chatgpt",
    voice: false,
    autoListen: false,
  }),
);
const { Guard } = require("../app/controls/guard");
fs.writeFileSync(
  path.join(root, "skills.json"),
  JSON.stringify([
    {
      name: "Safe preview",
      trigger: "safe preview",
      enabled: true,
      preview: true,
      instructions: "Report Node help.",
    },
  ]),
);
const codex = require("../app/codex");
let page = 0,
  requests = 0,
  generated = false,
  audio = false,
  transcribed = false,
  preview = false,
  blocked = false,
  decision,
  opened = 0,
  guard;
const read = async () => "sample page " + page;
const observe = Guard.prototype.observe;
Guard.prototype.observe = function (frame) {
  guard = this;
  this.read = read;
  this.scrollChanged = (a, b) => (page === 20 ? null : a !== b);
  this.focused = async () => null;
  this.hands = () => ({});
  return observe.call(this, frame, false);
};
class Transport {
  async account() {
    return true;
  }
  async request(method, params) {
    if (method === "config/read") return { config: {} };
    if (method === "model/list")
      return { data: [{ model: "mock", inputModalities: ["image", "audio"] }] };
    if (method === "thread/start") {
      assert.match(params.baseInstructions, /^You are Opensky\./);
      assert.match(params.baseInstructions, /Settings > Skills/);
      assert.match(params.baseInstructions, /Settings > Schedules/);
      assert.doesNotMatch(params.baseInstructions, /Report Node help/);
      if (preview) {
        assert.match(params.baseInstructions, /Read-only turn/);
        assert.deepEqual(params.dynamicTools, []);
      } else {
        assert.match(params.baseInstructions, /Track unfinished steps/);
        assert.equal(params.dynamicTools[0].name, "desktop");
      }
      return { thread: { id: "synthetic" } };
    }
    if (method === "turn/interrupt") return {};
    assert.equal(method, "turn/start");
    if (generated) {
      assert.ok(
        params.input.some((item) =>
          audio && !transcribed
            ? item.type === "audio"
            : item.text?.includes("Node help"),
        ),
      );
      assert.ok(!JSON.stringify(params.input).includes("synthetic result"));
    }
    requests++;
    return { turn: { id: "turn" } };
  }
  send() {}
  close() {}
}
codex.Subscription = class extends codex.Subscription {
  constructor(key, callbacks) {
    super(
      key,
      {
        ...callbacks,
        localVoice: transcribed,
        frame: read,
        bind: generated ? callbacks.bind : undefined,
        zoom: undefined,
        arm() {},
        act: async ([step]) => {
          assert.equal(step.action, "scroll");
          page++;
          return guard.after(step, null, {
            hand: { scroll: { x: 500, y: 500 } },
          });
        },
      },
      Transport,
    );
    if (transcribed)
      this.speech.transcript = async () => "Use the terminal to show Node help";
  }
  async ask(text) {
    if (audio) await super.ask(null, "data:audio/wav;base64,AA==");
    else await super.ask(text);
    const params = { threadId: this.threadId, turnId: "turn" };
    if (generated) {
      const steps = [
        {
          action: "terminal",
          effect: "run",
          text: "node --help",
          expect: "synthetic",
        },
      ];
      const received = this.receive({
        id: 1,
        method: "item/tool/call",
        params: { ...params, tool: "desktop", arguments: { steps } },
      });
      if (preview) {
        await assert.rejects(received, /Preview only/);
        blocked = true;
        return;
      }
      await received;
      assert.ok(this.closed);
      return;
    }
    for (let id = 1; id <= 24; id++) {
      const steps = [{ action: "scroll", dy: 300, effect: "none" }];
      await this.receive({
        id,
        method: "item/tool/call",
        params: { ...params, tool: "desktop", arguments: { steps } },
      });
    }
    await this.receive({
      method: "item/agentMessage/delta",
      params: { ...params, delta: "Synthetic pages completed" },
    });
    await this.receive({
      method: "turn/completed",
      params: { ...params, turn: { id: "turn", status: "completed" } },
    });
  }
};
const terminal = require("../app/terminal");
const manual = terminal.runTerminal;
const { fakeTerminal } = require("./synthetic-terminal");
let launches = 0;
terminal.runTerminal = (command, options) =>
  manual(command, {
    ...options,
    ...(decision === undefined
      ? {}
      : {
          review: ({ step, kind }) => {
            assert.match(step.text, /node --help/i);
            assert.ok(step.text.endsWith("✓ synthetic"));
            assert.equal(kind, "run");
            opened++;
            return decision;
          },
        }),
    start: async () => {
      launches++;
    },
    run: assert.fail,
    launchConsole: fakeTerminal((program, args) => {
      assert.match(program, /node/i);
      assert.deepEqual(args, ["--help"]);
      launches++;
      return { stdout: "synthetic result" };
    }),
  });
require("../app/main");
ipcMain.removeAllListeners("warm");
const deadline = setTimeout(() => app.exit(1), 30000);
app
  .whenReady()
  .then(async () => {
    let bar;
    for (let i = 0; i < 200; i++) {
      bar = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("bar.html"),
      );
      if (bar && !bar.webContents.isLoading()) break;
      await wait(50);
    }
    const js = (source) => bar.webContents.executeJavaScript(source);
    for (
      let i = 0;
      i < 100 && !(await js("typeof prefs !== 'undefined' && !!prefs"));
      i++
    )
      await wait(50);
    await js('openSettings("more")');
    const actionChoices =
      '$("settings").querySelector(\'[aria-label="Action speed"]\')';
    const tier = await js("prefs.speed");
    for (const [index, speed] of ["slow", "balanced", "fast"].entries()) {
      await js(`${actionChoices}.querySelectorAll("button")[${index}].click()`);
      for (let i = 0; i < 100 && (await js("prefs.actionSpeed")) !== speed; i++)
        await wait(50);
      assert.equal(await js("prefs.actionSpeed"), speed);
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(root, "preferences.json"), "utf8"))
          .actionSpeed,
        speed,
      );
      assert.equal(await js("prefs.speed"), tier);
    }
    await js("closeSettings()");
    console.log(
      "PASS action speed switches and persists separately from model speed",
    );
    await js('sky.send("command","Summarize the synthetic pages")');
    for (let i = 0; i < 200; i++) {
      if (
        await js(
          'document.querySelector("#sheet .reply")?.innerText.includes("Synthetic pages completed")',
        )
      )
        break;
      await wait(50);
    }
    assert.equal(requests, 1);
    assert.equal(page, 24);
    assert.equal(
      await js('document.querySelector("#sheet .reply")?.innerText.trim()'),
      "Synthetic pages completed",
    );
    console.log(
      "PASS one typed request, 24 verified rounds, final answer in bar",
    );
    await js('sky.send("command","/terminal hostname && whoami")');
    for (
      let i = 0;
      i < 100 &&
      !(await js(
        'document.querySelector("#sheet .reply")?.innerText.includes("/terminal hostname")',
      ));
      i++
    )
      await wait(50);
    assert.match(
      await js('document.querySelector("#sheet .reply")?.innerText'),
      /\/terminal hostname/,
    );
    require("electron").dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [process.execPath],
    });
    const review = () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("review.html"),
      );
    for (const [command, expected] of [
      ["/terminal hostname", /hostname/i],
      ["/terminal app", /electron/i],
      ['/terminal run ["--version"]', /--version/],
      ...(process.platform === "win32" ? [["open terminal", /cmd\.exe/i]] : []),
    ]) {
      await js('sky.send("command",' + JSON.stringify(command) + ")");
      for (let i = 0; i < 100 && !review()?.isVisible(); i++) await wait(50);
      assert.ok(review()?.isVisible());
      assert.match(
        await review().webContents.executeJavaScript("document.body.innerText"),
        expected,
      );
      await js('sky.send("stop")');
      for (let i = 0; i < 100 && review(); i++) await wait(50);
      assert.equal(review(), undefined);
    }
    assert.equal(launches, 0);
    assert.equal(requests, 1);
    console.log(
      "PASS local terminal help, separate review and Stop without execution",
    );
    generated = true;
    const prompt = () =>
      js('sky.send("command","Use the terminal to show Node help")');
    await prompt();
    for (let i = 0; i < 100 && !review()?.isVisible(); i++) await wait(50);
    assert.ok(review()?.isVisible(), "AI proposal did not reach review");
    assert.match(
      await review().webContents.executeJavaScript("document.body.innerText"),
      /node --help/i,
    );
    await js('sky.send("stop")');
    for (let i = 0; i < 100 && review(); i++) await wait(50);
    assert.equal(launches, 0);
    // Test doubles for both consent and the process. No clicks or OS input.
    for (const accept of [false, true, true, true]) {
      decision = accept;
      audio = launches >= 1;
      transcribed = launches === 2;
      const previous = opened;
      await prompt();
      for (let i = 0; i < 100 && opened === previous; i++) await wait(50);
      assert.equal(opened, previous + 1);
      const outcome = accept
        ? 'document.querySelector("#sheet").innerText'
        : "hint";
      const expected = accept ? /Exit 0 · ✓ synthetic/ : /Cancelled/;
      for (let i = 0; i < 100 && !expected.test(await js(outcome)); i++)
        await wait(50);
      assert.match(await js(outcome), expected);
      assert.equal(launches, Math.max(0, opened - 1));
    }
    assert.equal(requests, 6);
    audio = transcribed = false;
    preview = true;
    await js('sky.send("command","safe preview")');
    for (let i = 0; i < 100 && !blocked; i++) await wait(50);
    assert.ok(blocked, "preview action rejected");
    assert.equal(opened, 4);
    assert.equal(launches, 3);
    console.log(
      "PASS synthetic text and audio terminal proposals, review, Stop, refusal, local output and no replay",
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(deadline);
    app.exit(process.exitCode || 0);
  });
