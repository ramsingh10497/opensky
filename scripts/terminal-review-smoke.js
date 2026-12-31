// Opt-in interactive test only. A person must review and click Allow.
// Run with node scripts/terminal-review-smoke.js
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
if (!process.versions.electron) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "opensky-terminal-review-"),
  );
  try {
    const child = require("node:child_process").spawnSync(
      process.execPath,
      [path.join(__dirname, "start.js"), __filename, root],
      { stdio: "inherit" },
    );
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return;
}
const { app } = require("electron");
const root = process.argv.at(-1);
assert.match(path.basename(root), /^opensky-terminal-review-/);
app.setPath("userData", root);
const { approve } = require("../app/controls/review");
const { runTerminal } = require("../app/terminal");
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(async () => {
    const controller = new AbortController();
    let staged = false;
    const result = await runTerminal(
      { mode: "proposal", text: "node --version", expect: "v" },
      {
        signal: controller.signal,
        review: (proposal) => {
          assert.match(proposal.step.text, /^node --version\n/);
          staged = true;
          console.log("Native terminal ready. Waiting for a human decision.");
          return approve(proposal, (s) => s, {
            globalKeys: false,
            onStop: () => controller.abort(),
          });
        },
      },
    );
    assert.ok(staged);
    if (result === null) {
      console.log("No approval. Command did not run.");
      return;
    }
    assert.match(result, /^Exit 0 · ✓ v\nv\d+\.\d+\.\d+$/);
    console.log(
      "PASS native terminal, human approval, version output and exit status",
    );
  })
  .catch(() => {
    console.error("Native review did not complete.");
    process.exitCode = 1;
  })
  .finally(() => {
    app.exit(process.exitCode || 0);
  });
