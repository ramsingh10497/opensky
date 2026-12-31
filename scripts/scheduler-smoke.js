// Isolated app integration. Synthetic provider, no microphone or desktop input.
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
// Run with node scripts/scheduler-smoke.js. Use separate Electron processes so
// no in-memory timer, consent token or renderer state survives the restart.
if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-scheduler-ui-"));
  try {
    for (const phase of ["create", "verify"]) {
      const { status, error } = require("node:child_process").spawnSync(
        process.execPath,
        [path.join(__dirname, "start.js"), __filename, phase, root],
        { stdio: "inherit" },
      );
      if (error) throw error;
      if (status !== 0) {
        process.exitCode = 1;
        break;
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return;
}
const { app, BrowserWindow, ipcMain } = require("electron");
const [phase, dir] = process.argv.slice(-2);
assert.match(phase, /^(create|verify)$/);
app.setPath("userData", dir);
if (phase === "create") {
  fs.writeFileSync(
    path.join(dir, "skills.json"),
    JSON.stringify([
      {
        name: "Test skill!",
        trigger: "test skill",
        instructions: "Synthetic skill instructions",
        enabled: true,
      },
      {
        name: "Disabled",
        trigger: "disabled",
        instructions: "Never run",
        enabled: false,
      },
    ]),
  );
  fs.writeFileSync(
    path.join(dir, "preferences.json"),
    JSON.stringify({
      onboarded: true,
      provider: "chatgpt",
      voice: false,
      autoListen: false,
    }),
  );
}
const calls = [];
require("../app/scheduler/text").currentAccount = async () => "test-account";
require("../app/scheduler/text").textTask = async (prompt) => {
  calls.push(prompt);
  return "Synthetic scheduler result: " + prompt;
};
require("../app/main");
ipcMain.removeAllListeners("warm");
const deadline = setTimeout(() => {
  console.error("Scheduler UI timeout");
  app.exit(1);
}, 45000);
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
    const until = async (source) => {
      for (let i = 0; i < 200; i++) {
        if (await js(source)) return;
        await wait(50);
      }
      throw Error("UI condition failed: " + source);
    };
    await until("typeof prefs !== 'undefined' && !!prefs");
    if (phase === "create") {
      await js(
        'sky.send("command","Schedule every Monday at 9 am @Test skill!")',
      );
      await until('!!$("settings").querySelector("textarea")');
      assert.equal(
        await js('$("settings").querySelector("textarea").value'),
        "@Test skill!",
      );
      assert.equal(
        await js('$("settings").querySelectorAll("select")[1].value'),
        "weekly",
      );
      await js(
        'Array.from($("settings").querySelectorAll("button")).find(b=>b.textContent==="Review").click()',
      );
      await until('$("settings").innerText.includes("plan allowance")');
      await js(
        'Array.from($("settings").querySelectorAll("button")).find(b=>b.textContent==="Cancel").click()',
      );
    } else await js('openSettings("schedules")');
    await until('$("settings").innerText.includes("New schedule")');
    const click = (name) =>
      js(
        `Array.from($("settings").querySelectorAll("button")).find(b=>b.textContent===${JSON.stringify(name)}).click()`,
      );
    if (phase === "create") {
      assert.doesNotMatch(
        await js('$("settings").innerText'),
        /false|undefined/,
      );
      await click("New schedule");
      await click("Cancel");
      await until('$("settings").innerText.includes("New schedule")');
      assert.equal((await js('sky.invoke("scheduleList")')).tasks.length, 0);
      const future = Date.now() + 10000;
      for (const skill of [false, true]) {
        await click("New schedule");
        await until('!!$("settings").querySelector("textarea")');
        await until(
          '$("settings").querySelectorAll("select")[2].options.length===2',
        );
        const at = new Date(
          future - new Date(future).getTimezoneOffset() * 60000,
        )
          .toISOString()
          .slice(0, 19);
        await js(
          `{const panel=$("settings");const repeat=panel.querySelectorAll("select")[1];repeat.value="once";repeat.onchange();panel.querySelector('input[type="datetime-local"]').value=${JSON.stringify(at)};if (${skill}) {const picker=panel.querySelectorAll("select")[2];picker.value="Test skill!";picker.onchange()} else {panel.querySelector("input").value="Synthetic test";panel.querySelector("textarea").value="Generate a synthetic note"}}`,
        );
        await click("Review");
        await until('$("settings").innerText.includes("plan allowance")');
        if (skill)
          assert.match(
            await js('$("settings").innerText'),
            /Synthetic skill instructions/,
          );
        assert.equal(calls.length, 0);
        await click("Save");
        await until('$("settings").innerText.includes("New schedule")');
      }
      assert.equal(calls.length, 0);
      assert.equal(
        fs
          .readFileSync(path.join(dir, "scheduler.dat"), "utf8")
          .includes("Synthetic"),
        false,
      );
      console.log(
        "PASS scheduler UI cancellation, prompt and skill review, encrypted save before restart",
      );
      return;
    }
    await until(
      '(async()=> (await sky.invoke("scheduleList")).runs.filter(r=>r.status==="completed").length===2)()',
    );
    assert.deepEqual(calls, [
      "Generate a synthetic note",
      "Synthetic skill instructions",
    ]);
    const state = await js('sky.invoke("scheduleList")');
    assert.ok(
      state.tasks.every((task) => !("account" in task) && !("skill" in task)),
    );
    await until('$("settings").querySelectorAll("button.ln").length===4');
    await js('$("settings").querySelectorAll("button.ln")[2].click()');
    await until(
      '$("settings").innerText.includes("Synthetic scheduler result: Synthetic skill instructions")',
    );
    await click("Back");
    for (let n = 2; n > 0; n--) {
      await until('$("settings").innerText.includes("New schedule")');
      await js('$("settings").querySelector("button.ln").click()');
      await click("Delete");
      await click("Delete");
      await until('$("settings").innerText.includes("New schedule")');
    }
    assert.equal((await js('sky.invoke("scheduleList")')).tasks.length, 0);
    await click("New schedule");
    await js(`{
      const panel=$("settings");
      const mode=panel.querySelector("select");
      mode.value="reminder";
      mode.onchange();
      panel.querySelector("input").value="Local example";
      panel.querySelector("textarea").value="Synthetic reminder";
    }`);
    await click("Review");
    await until(
      '!!Array.from($("settings").querySelectorAll("button")).find(b=>b.textContent==="Save")',
    );
    await click("Save");
    const edit = async () => {
      await until('!!$("settings").querySelector("button.ln")');
      await js('$("settings").querySelector("button.ln").click()');
    };
    await edit();
    await click("Pause");
    await until('$("settings").innerText.includes("Paused")');
    await edit();
    await click("Resume");
    await edit();
    await click("Run now");
    await until('$("settings").innerText.includes("Run history")');
    await until(
      '(async()=> (await sky.invoke("scheduleList")).runs[0]?.result==="Synthetic reminder")()',
    );
    assert.equal(calls.length, 2);
    await edit();
    await click("Delete");
    await click("Delete");
    await until('$("settings").innerText.includes("New schedule")');
    assert.equal((await js('sky.invoke("scheduleList")')).runs.length, 0);
    assert.equal(
      fs
        .readFileSync(path.join(dir, "scheduler.dat"), "utf8")
        .includes("Synthetic"),
      false,
    );
    console.log(
      "PASS scheduler restart, automatic prompt and skill execution, visible result, reminder, pause/resume, Run now and confirmed deletion",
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
