const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { terminalCommand, runTerminal } = require("../app/terminal");
const fs = require("node:fs");
const os = require("node:os");
const { modelTool, modelSteps, validate } = require("../app/commands");
const { fakeTerminal } = require("../scripts/synthetic-terminal");
const { terminalGuide, proposal } = require("../app/terminal");
const { resolveProgram } = require("../app/terminal-session");
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "terminal-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(
    dir,
    process.platform === "win32" ? "example-tool.exe" : "example-tool",
  );
  fs.writeFileSync(file, "synthetic", { mode: 0o700 });
  const controller = new AbortController();
  const command = {
    mode: "proposal",
    text: 'example-tool inspect "sample data"',
    expect: "ready",
  };
  const options = {
    signal: controller.signal,
    resolveProgram: (name) => resolveProgram(name, dir),
    launchConsole: fakeTerminal(assert.fail),
    review: assert.fail,
    run: assert.fail,
  };
  return { file, command, options, controller };
}
test("visible terminal stages before approval and checks both status and expected output", async (t) => {
  const { command, options } = fixture(t);
  for (const [code, stdout, status] of [
    [0, "ready", "Exit 0 · ✓ ready"],
    [3, "ready", "Exit 3"],
    [0, "other", "Exit 0 · ✗ ready"],
  ]) {
    const events = [];
    const result = await runTerminal(command, {
      ...options,
      launchConsole: fakeTerminal(
        (file, args, opts) => {
          assert.deepEqual(args, ["inspect", "sample data"]);
          assert.equal(opts.shell, false);
          assert.equal(opts.env.NODE_OPTIONS, undefined);
          events.push("run");
          return { code, stdout };
        },
        (value) =>
          events.push(value.includes("> " + command.text) ? "stage" : "result"),
      ),
      review: ({ step, strict }) => {
        assert.equal(strict, true);
        assert.ok(step.text.startsWith(command.text + "\n"));
        assert.ok(step.text.endsWith("✓ ready"));
        events.push("review");
        return true;
      },
    });
    assert.deepEqual(events, ["stage", "review", "run", "result"]);
    assert.equal(result, status + "\n" + stdout);
  }
});
test("missing or replaced executable cannot run", async (t) => {
  const { file, command, options } = fixture(t);
  await assert.rejects(
    runTerminal(command, {
      ...options,
      review: () => {
        fs.appendFileSync(file, "changed");
        return true;
      },
    }),
    /Target changed/,
  );
  fs.unlinkSync(file);
  await assert.rejects(
    runTerminal(command, { ...options, launchConsole: assert.fail }),
    /Program not found/,
  );
});
test(
  "closing a terminal dismisses the pending review",
  { timeout: 3000 },
  async (t) => {
    const { command, options } = fixture(t);
    let peer;
    const value = await runTerminal(command, {
      ...options,
      launchConsole: fakeTerminal(assert.fail, (_, socket) => {
        peer = socket;
      }),
      review: ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve(false), {
            once: true,
          });
          peer.destroy();
        }),
    });
    assert.equal(value, null);
  },
);
test(
  "Stop interrupts a running terminal program",
  { timeout: 3000 },
  async (t) => {
    const { controller, command, options } = fixture(t);
    const stopped = Promise.withResolvers();
    await assert.rejects(
      runTerminal(command, {
        ...options,
        review: () => true,
        launchConsole: fakeTerminal((file, args, opts, child) => {
          child.once("close", stopped.resolve);
          controller.abort();
        }),
      }),
    );
    await stopped.promise;
  },
);
test("AI commands use literal arguments outside the old catalog", () => {
  assert.deepEqual(proposal('example-tool inspect "sample data" --json'), {
    program: "example-tool",
    args: ["inspect", "sample data", "--json"],
  });
  assert.deepEqual(proposal("git diff --stat"), {
    program: "git",
    args: ["diff", "--stat"],
  });
  for (const bad of [
    "tool | sort",
    "x\nwhoami",
    'x "missing',
    "pwsh.exe -c test",
    "a.bat",
    "a.cmd",
    "a.exe & b",
    "x $HOME",
    "x \u202ehi",
  ])
    assert.equal(proposal(bad), null);
});

test("dispatch reparses the proposal, ignores extra arguments and rejects changed consent", async () => {
  const denied = {
    launchConsole: fakeTerminal(assert.fail),
    signal: new AbortController().signal,
    review: assert.fail,
    pick: assert.fail,
    start: assert.fail,
    run: assert.fail,
  };
  await assert.rejects(
    runTerminal({ mode: "proposal", text: "node --eval 1" }, denied),
    /Unsupported action/,
  );
  const plan = { mode: "proposal", text: "hostname", args: ["--extra"] };
  const controller = new AbortController();
  await assert.rejects(
    runTerminal(plan, {
      ...denied,
      signal: controller.signal,
      review: () => {
        controller.abort();
        return true;
      },
    }),
    { name: "AbortError" },
  );
  assert.equal(
    await runTerminal(plan, { ...denied, review: () => false }),
    null,
  );
  let approved;
  const value = await runTerminal(plan, {
    ...denied,
    review: ({ step }) => {
      const [command, file, cwd] = step.text.split("\n");
      assert.equal(command, "hostname");
      assert.equal(cwd, os.homedir());
      approved = file;
      plan.text = "whoami";
      return true;
    },
    launchConsole: fakeTerminal((file, args, options) => {
      assert.equal(file, approved);
      assert.deepEqual(args, []);
      assert.equal(options.shell, false);
      return { stdout: "synthetic" };
    }),
  });
  assert.equal(value, "Exit 0\nsynthetic");
});

test("only the interactive model can propose a single reviewed terminal step", () => {
  const client = { terminalCommands: terminalGuide };
  const step = { action: "terminal", text: "node --version", effect: "run" };
  const actions = (c) =>
    modelTool(c).parameters.properties.steps.items.properties.action.enum;
  assert.ok(actions(client).includes("terminal"));
  assert.ok(!actions({}).includes("terminal"));
  assert.deepEqual(modelSteps([step], client), [step]);
  assert.throws(() => validate([step]));
  assert.throws(() => modelSteps([step], {}));
  for (const batch of [
    [step, step],
    [{ action: "wait", effect: "none" }, step],
    [{ ...step, effect: "none" }],
    [{ ...step, approved: true }],
    [{ ...step, text: "hostname && whoami" }],
  ])
    assert.throws(() => modelSteps(batch, client));
});

test("terminal proposals cannot supply shell syntax, paths, code or unreviewed flags", () => {
  for (const value of [
    "",
    null,
    {},
    "node -e test",
    "cmd.exe",
    "/terminal js 2+2",
    "hostname > out",
    "hostname\nwhoami",
    "whoami /all",
    "../../hostname",
    "git --version && hostname",
    'tasklist /fi "IMAGENAME eq a.exe" & start',
    'tasklist /fi "IMAGENAME eq *.exe"',
  ])
    assert.equal(proposal(value), null);
  assert.deepEqual(proposal("node --version").args, ["--version"]);
  if (process.platform === "win32")
    assert.deepEqual(proposal('tasklist /fi "IMAGENAME eq notepad.exe"').args, [
      "/fi",
      "IMAGENAME eq notepad.exe",
    ]);
});

test("manual programs require a local selection and fresh review", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-program-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "sample app.exe");
  fs.writeFileSync(file, "sample", { mode: 0o700 });
  const actual = fs.realpathSync.native(file);
  const { signal } = new AbortController();
  const options = {
    signal,
    pick: async () => file,
    review: assert.fail,
    start: assert.fail,
    run: assert.fail,
  };
  for (const line of ["/terminal app", "/terminal run"]) {
    const command = terminalCommand(line);
    assert.equal(
      await runTerminal(command, { ...options, pick: async () => null }),
      null,
    );
    assert.equal(
      await runTerminal(command, { ...options, review: () => false }),
      null,
    );
    await assert.rejects(
      runTerminal(command, {
        ...options,
        review: () => {
          fs.appendFileSync(file, "changed");
          return true;
        },
      }),
    );
    await assert.rejects(
      runTerminal(command, { ...options, pick: () => "relative.exe" }),
    );
  }
  let launched = 0;
  assert.equal(
    await runTerminal(terminalCommand("/terminal app"), {
      ...options,
      review: ({ step }) => step.text.startsWith(actual + "\n"),
      start: (program, args, opts) => {
        launched++;
        assert.equal(program, actual);
        assert.deepEqual(args, []);
        assert.equal(opts.shell, false);
      },
    }),
    "sample app.exe",
  );
  assert.equal(launched, 1);
});
test("manual run preserves literal arguments, multiline results and Stop", async () => {
  const args = ["-c", "print('testing')", "spaces & symbols | untouched"];
  const command = terminalCommand("/terminal run " + JSON.stringify(args));
  const controller = new AbortController();
  const options = {
    signal: controller.signal,
    pick: () => process.execPath,
    review: ({ step, kind }) => {
      assert.equal(kind, "run");
      assert.deepEqual(step.text.split("\n"), [
        fs.realpathSync.native(process.execPath),
        JSON.stringify(args),
        os.homedir(),
      ]);
      return true;
    },
  };
  const result = await runTerminal(command, {
    ...options,
    run: (file, received, opts) => {
      assert.equal(file, fs.realpathSync.native(process.execPath));
      assert.deepEqual(received, args);
      assert.equal(opts.shell, false);
      assert.equal(opts.signal, controller.signal);
      assert.ok(opts.timeout > 0 && opts.maxBuffer <= 65536);
      assert.equal(opts.env.NODE_OPTIONS, undefined);
      assert.equal(opts.env.OPENAI_API_KEY, undefined);
      return { stdout: "one\r\ntwo\n" };
    },
  });
  assert.equal(result, "one\ntwo");
  const diagnostic = await runTerminal(command, {
    ...options,
    run: () => {
      throw Object.assign(Error("private arguments"), {
        code: 1,
        stderr: "sample error",
      });
    },
  });
  assert.match(diagnostic, /\(1\)\nsample error/);
  assert.doesNotMatch(diagnostic, /private arguments/);
  await assert.rejects(
    runTerminal(command, {
      ...options,
      run: () => {
        controller.abort();
        return { stdout: "late" };
      },
    }),
    { name: "AbortError" },
  );
});
test("opening a terminal cannot append a command or reuse approval", async () => {
  assert.deepEqual(
    terminalCommand("open terminal"),
    terminalCommand("/terminal open"),
  );
  for (const bad of [
    "open echo",
    "app program",
    "run extra",
    "run [1]",
    'run ["\\u0000"]',
    "js",
    "js " + "a".repeat(4200),
  ])
    assert.equal(terminalCommand("/terminal " + bad), "");
  if (
    process.platform === "linux" &&
    !fs.existsSync("/usr/bin/x-terminal-emulator")
  )
    return;
  let reviewed = false;
  await runTerminal(terminalCommand("open terminal"), {
    signal: new AbortController().signal,
    review: ({ step }) => {
      reviewed = true;
      assert.ok(path.isAbsolute(step.text.split("\n")[0]));
      return true;
    },
    start: (file, args, opts) => {
      assert.ok(reviewed);
      assert.equal(opts.shell, false);
      assert.ok(path.isAbsolute(file));
    },
    run: assert.fail,
  });
  assert.ok(reviewed);
});
test("JavaScript passes the exact reviewed snippet to Node", async (t) => {
  const code = "console.log(6 * 7)";
  const command = terminalCommand("/terminal js " + code);
  assert.deepEqual(command.args, ["--eval", code]);
  const paths =
    process.platform === "win32"
      ? [path.join(process.env.ProgramFiles, "nodejs", "node.exe")]
      : ["/usr/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node"];
  if (!paths.some((p) => fs.existsSync(p)))
    return t.skip("Node outside standard paths");
  const result = await runTerminal(command, {
    signal: new AbortController().signal,
    review: ({ step }) => step.text.includes(code),
    run: (file, args, options) => {
      assert.deepEqual(args, ["--eval", code]);
      assert.equal(options.shell, false);
      return { stdout: "42\n" };
    },
  });
  assert.equal(result, "42");
});

test("unsupported terminal lines stay local and never reach execution", async () => {
  assert.equal(terminalCommand("explain /terminal"), null);
  for (const suffix of [
    "",
    " hostname && whoami",
    " hostname\nwhoami",
    " whoami /all",
    " ./hostname",
    " $(date)",
    " whoami > out",
    " hostname\0",
  ]) {
    const command = terminalCommand(" /terminal" + suffix);
    assert.equal(command, "");
    assert.match(
      await runTerminal(command, { review: assert.fail, run: assert.fail }),
      /\/terminal hostname/,
    );
  }
  assert.match(
    await runTerminal("anything", { review: assert.fail, run: assert.fail }),
    /whoami/,
  );
});
test("review binds exactly one fixed executable with no arguments or inherited secrets", async () => {
  for (const command of ["hostname", "whoami"]) {
    const { signal } = new AbortController();
    let approved,
      calls = 0;
    const result = await runTerminal(
      terminalCommand(" /TERMINAL  " + command + " "),
      {
        signal,
        review: (proposal) => {
          assert.equal(proposal.kind, "run");
          assert.equal(proposal.signal, signal);
          approved = proposal.step.text;
          return true;
        },
        run: (file, args, options) => {
          calls++;
          assert.equal(file, approved);
          assert.ok(path.isAbsolute(file));
          assert.equal(path.basename(file, ".exe"), command);
          assert.deepEqual(args, []);
          assert.equal(options.shell, false);
          assert.equal(options.signal, signal);
          assert.equal(options.timeout, 5000);
          assert.equal(options.maxBuffer, 4096);
          assert.deepEqual(
            Object.keys(options.env),
            process.platform === "win32" ? ["SystemRoot"] : ["LANG"],
          );
          return { stdout: "sample\r\n" };
        },
      },
    );
    assert.equal(calls, 1);
    assert.equal(result, command + "\nsample");
  }
});
test("refusal, stale approval, Stop and unsafe output fail closed", async () => {
  for (const value of [false, undefined, "true", 1]) {
    assert.equal(
      await runTerminal("hostname", {
        signal: new AbortController().signal,
        review: () => value,
        run: assert.fail,
      }),
      null,
    );
  }
  for (const point of ["before", "review", "execution", "invalid"]) {
    const controller = new AbortController();
    if (point === "before") controller.abort();
    await assert.rejects(
      runTerminal("hostname", {
        signal: controller.signal,
        review: () => {
          if (point === "review") controller.abort();
          return true;
        },
        run: () => {
          if (point === "execution") controller.abort();
          return { stdout: "sample\x1b[0m" };
        },
      }),
      point === "invalid" ? Error : { name: "AbortError" },
    );
  }
});
