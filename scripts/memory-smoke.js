// Real bar, IPC, OS-backed encryption, ChatGPT connector and process restart.
// Only synthetic frames, transcripts and provider replies. No desktop actions.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
if (!process.versions.electron) {
  const root = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "opensky-memory-smoke-"),
  );
  try {
    for (const stage of ["save", "resume", "cleared"]) {
      const child = require("node:child_process").spawnSync(
        process.execPath,
        [path.join(__dirname, "start.js"), __filename, stage, root],
        { stdio: "inherit" },
      );
      if (child.error) throw child.error;
      assert.equal(child.status, 0, stage);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return;
}
const { app, BrowserWindow, ipcMain } = require("electron");
const root = process.argv.at(-1),
  stage = process.argv.at(-2);
assert.match(path.basename(root), /^opensky-memory-smoke-/);
app.setPath("userData", root);
fs.writeFileSync(
  path.join(root, "preferences.json"),
  JSON.stringify({
    onboarded: true,
    provider: "chatgpt",
    voice: false,
    localVoice: true,
    autoListen: false,
  }),
);
const { Guard } = require("../app/controls/guard");
Guard.prototype.map = async () => [];
Guard.prototype.focused = async () => null;
const requests = [];
let atlasAttempts = 0;
class Fake {
  async account() {
    return true;
  }
  async request(method, p) {
    if (method === "config/read") return { config: {} };
    if (method === "model/list")
      return { data: [{ model: "mock", inputModalities: ["image", "audio"] }] };
    if (method === "thread/start") {
      assert.ok(p.ephemeral);
      return { thread: { id: "sample" } };
    }
    if (method === "turn/interrupt") return {};
    assert.equal(method, "turn/start");
    requests.push(
      p.input
        .filter((x) => x.type === "text")
        .map((x) => x.text)
        .join("\n"),
    );
    return { turn: { id: "test" } };
  }
  close() {}
}
const codex = require("../app/codex");
codex.Subscription = class extends codex.Subscription {
  constructor(key, callbacks) {
    super(
      key,
      {
        ...callbacks,
        arm() {},
        localVoice: true,
        frame: async () => "sample",
        bind: undefined,
        zoom: undefined,
        act: assert.fail,
      },
      Fake,
    );
    this.speech.transcript = async () =>
      "When I say Atlas, I mean the desktop app.";
  }
  async ask(text) {
    if (text === "Synthetic voice turn")
      await super.ask(null, "data:audio/wav;base64,AA==");
    else await super.ask(text);
    const launch = stage === "save" && text === "Open Atlas";
    if (
      (stage === "save" && text === "Inspect sample invoice") ||
      (launch && ++atlasAttempts === 1)
    )
      return this.fail("Paused · The target changed. Ask again.");
    const params = { threadId: this.threadId, turnId: "test" };
    await this.receive({
      method: "item/agentMessage/delta",
      params: {
        ...params,
        delta: launch ? "Which Atlas?" : "Sample result " + requests.length,
      },
    });
    await this.receive({
      method: "turn/completed",
      params: { ...params, turn: { id: "test", status: "completed" } },
    });
  }
};
require("../app/main");
ipcMain.removeAllListeners("warm");
const deadline = setTimeout(() => app.exit(1), 30000);
app
  .whenReady()
  .then(async () => {
    let bar;
    for (let i = 0; i < 180; i++) {
      bar = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("bar.html"),
      );
      if (bar && !bar.webContents.isLoading()) break;
      await wait(50);
    }
    const js = (source) => bar.webContents.executeJavaScript(source);
    const until = async (source) => {
      for (let i = 0; i < 160; i++) {
        if (await js(source)) return;
        await wait(40);
      }
      throw Error(
        "Timeout " + source + " " + (await js("document.body.innerText")),
      );
    };
    const shown = (label) =>
      until('$("settings").innerText.includes(' + JSON.stringify(label) + ")");
    const click = async (label) => {
      await shown(label);
      await js(
        '[...$("settings").querySelectorAll("button")].find(b=>b.innerText.split("\\n")[0].trim()===' +
          JSON.stringify(label) +
          ").click()",
      );
    };
    const list = () => js('sky.invoke("memoryList")');
    const open = async () => {
      await js('openSettings("main")');
      await click("Memory");
      await shown("Save chat history");
    };
    const send = async (text) => {
      const n = requests.length + 1;
      await js('sky.send("command",' + JSON.stringify(text) + ")");
      await until(
        'document.querySelector("#sheet .reply")?.innerText.includes("Sample result ' +
          n +
          '")',
      );
    };
    await until('typeof prefs !== "undefined" && !!prefs');
    await open();
    if (stage === "save") {
      assert.equal((await list()).save, false);
      for (const [label, key] of [
        ["Save chat history", "save"],
        ["Use context", "recall"],
      ]) {
        await click(label);
        await until(
          '(async()=> (await sky.invoke("memoryList")).' + key + ")()",
        );
        await wait(100);
      }
      await click("New chat");
      await until('$("settings").hidden');
      await send("Describe Atlas");
      await send("Synthetic voice turn");
      assert.equal((await list()).notes.length, 1);
      assert.equal((await list()).chats.length, 1);
      await js('sky.send("command","Inspect sample invoice")');
      await until('document.body.innerText.includes("target changed")');
      await open();
      await click("New chat");
      await until('$("settings").hidden');
      await js('sky.send("command","Open Atlas")');
      await until(
        '(async()=> (await sky.invoke("memoryList")).chats[0]?.title === "Open Atlas")()',
      );
      await until('document.body.innerText.includes("target changed")');
      assert.equal(atlasAttempts, 1);
      await js('sky.send("command","Open Atlas")');
      await until('document.body.innerText.includes("Which Atlas?")');
      assert.equal(atlasAttempts, 2);
      const file = fs.readdirSync(root).find((f) => /^memory-.+\.dat$/.test(f));
      assert.ok(file);
      assert.ok(!fs.readFileSync(path.join(root, file)).includes("Atlas"));
    } else if (stage === "resume") {
      await click("Open Atlas");
      await shown("Which Atlas?");
      await shown("Target changed");
      await click("Cancel");
      await shown("Describe Atlas");
      await js(
        'const f=$("settings").querySelector("input.find");f.value="nonexistent";f.oninput()',
      );
      await shown("No matching chats.");
      await js('f.value="Sample result";f.oninput()');
      await click("Describe Atlas");
      await shown("Sample result 2");
      await js(
        '$("settings").querySelector("input.field").value="Project Atlas"',
      );
      await click("Rename");
      await click("Project Atlas");
      await click("Continue");
      await until('$("settings").hidden');
      assert.equal(requests.length, 0);
      await send("Which app did I mean?");
      assert.match(requests[0], /Sample result 2/);
      assert.match(requests[0], /desktop app/);
      await open();
      await click("New chat");
      await until('$("settings").hidden');
      await send("Explain Atlas");
      assert.match(requests[1], /desktop app/);
      assert.doesNotMatch(requests[1], /Sample result/);
      await open();
      await click("New chat");
      await until('$("settings").hidden');
      await send("Inspect sample invoice");
      assert.match(requests[2], /Never replay an old click/);
      await open();
      await click("New chat");
      await until('$("settings").hidden');
      await send("Open Atlas");
      assert.equal(requests.length, 4);
      assert.match(requests[3], /Never replay an old click/);
      assert.doesNotMatch(requests[3], /Which Atlas\?|Describe Atlas/);
      await open();
      await click("Saved memories");
      await click("New memory");
      await js(
        '$("settings").querySelector("textarea").value="Use kilometres"',
      );
      await click("Save");
      await shown("Save chat history");
      await click("Saved memories");
      await click("Use kilometres");
      await js('$("settings").querySelector("textarea").value="Use metres"');
      await click("Save");
      await shown("Save chat history");
      await click("Saved memories");
      await click("Use metres");
      await click("Delete");
      await shown("This cannot be undone.");
      await click("Delete");
      await shown("Save chat history");
      assert.equal((await list()).notes.length, 1);
      await js(`(async () => {
        let state = await sky.invoke("memoryList");
        for (let i = 1; i < 40; i++)
          state = await sky.invoke("memoryChange", {
            action: "note", value: "Sample note " + i, revision: state.revision
          });
      })()`);
      await js("closeSettings()");
      await send("Remember that I use metres");
      await until(
        'document.querySelector("#sheet .reply")?.innerText.includes("Couldn’t save this preference")',
      );
      await open();
      await click("Saved memories");
      await shown("40 saved memories");
      assert.equal(
        await js('$("settings").innerText.includes("New memory")'),
        false,
      );
      await click("Sample note 39");
      await click("Delete");
      await shown("This cannot be undone.");
      await click("Delete");
      await shown("Save chat history");
      assert.equal((await list()).notes.length, 39);
      await click("New chat");
      await until('$("settings").hidden');
      await send("Remember that I use metres");
      assert.equal((await list()).notes[0].body, "I use metres");
      await open();
      await click("Erase all memory");
      await click("Cancel");
      await shown("Project Atlas");
      await click("Erase all memory");
      await click("Delete");
      await shown("No matching chats.");
    } else {
      assert.deepEqual((await list()).chats, []);
      assert.equal((await list()).recall, false);
      await js("closeSettings()");
      await send("Describe Atlas");
      assert.equal(requests[0], "Describe Atlas");
    }
    console.log("PASS memory", stage);
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(deadline);
    app.exit(process.exitCode || 0);
  });
