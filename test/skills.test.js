const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { manageSkill, skillPrompt } = require("../app/skills");

function profile(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "skills-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const save = (draft, name = "") =>
    manageSkill(directory, { action: "submit", draft, name });
  return { directory, save, file: path.join(directory, "skills.json") };
}

test("intent keeps direction and roles", (t) => {
  const { directory, save } = profile(t);
  assert.ok(save("Replies | Draft reply from Alice for Bob | First").saved);
  assert.equal(
    skillPrompt(directory, "Draft reply from Bob for Alice"),
    undefined,
  );
  assert.equal(
    skillPrompt(directory, "Draft reply for Alice from Bob"),
    undefined,
  );
  assert.match(
    skillPrompt(directory, "Write reply from Alice for Bob"),
    /First/,
  );
});

test("picker preserves punctuation and literal name separators", (t) => {
  const { directory, save } = profile(t);
  for (const [i, name] of [
    "Weekly",
    "Weekly!",
    'A-"B"_C?',
    "Weekly.",
  ].entries()) {
    assert.ok(save(name + " | Report " + i + " | sample " + i).saved);
    assert.match(
      skillPrompt(directory, "@" + JSON.stringify(name)),
      new RegExp("sample " + i),
    );
  }
});

test("restart loads the selected template and rules into a synthetic attendance review", (t) => {
  const { directory, save } = profile(t);
  const instructions =
    "Check this month's attendance. Flag only missing clock-outs with a clock-in. Skip holidays and leave. Show dates, recipients and draft for approval. To: hr@example.invalid, lead@example.invalid. Template: Please regularise {dates}.";
  assert.ok(save("Monthly | Regularisation check | " + instructions).saved);
  assert.ok(save("Other | Monday report | Private notes").saved);
  const prompt = execFileSync(
    process.execPath,
    [
      "-e",
      "process.stdout.write(require('./app/skills').skillPrompt(process.argv[1],'Regularisation check'))",
      directory,
    ],
    { cwd: path.join(__dirname, ".."), encoding: "utf8" },
  );
  assert.equal(prompt, skillPrompt(directory, "  REGULARISATION   check! "));
  assert.equal(
    skillPrompt(directory, "What is a regularisation check?"),
    undefined,
  );
  assert.doesNotMatch(prompt, /Private notes/);
  assert.match(prompt, /Stop and wait for explicit approval/);
  // Simulate a provider, without an email transport or a live account.
  const task = JSON.parse(prompt.split("\n")[1]);
  assert.deepEqual(task, { name: "Monthly", instructions });
  const month = prompt.match(/\d{4}-\d{2}/)[0];
  const rows = [
    [month + "-01", "work", "09:00", "17:00"],
    [month + "-02", "work", "09:00", null],
    [month + "-03", "holiday", "09:00", null],
    [month + "-04", "leave", "09:00", null],
    [month + "-05", "work", null, null],
    [month + "-06", "work", "08:45", null],
    ["2000-01-07", "work", "09:00", null],
  ];
  const dates = rows
    .filter(
      ([date, status, start, end]) =>
        date.startsWith(month) && status === "work" && start && !end,
    )
    .map((row) => row[0]);
  const [, recipients, template] = task.instructions.match(
    /To: (.+)\. Template: (.+)/,
  );
  const review = {
    dates,
    recipients: recipients.split(", "),
    draft: template.replace("{dates}", dates.join(", ")),
  };
  assert.deepEqual(review, {
    dates: [month + "-02", month + "-06"],
    recipients: ["hr@example.invalid", "lead@example.invalid"],
    draft: "Please regularise " + month + "-02, " + month + "-06.",
  });
});

test("invalid or colliding edits preserve the original and cannot shadow local commands", (t) => {
  const { directory, save, file } = profile(t);
  assert.ok(save("A | Daily review | First").saved);
  assert.ok(save("B | Weekly review | Second").saved);
  const before = fs.readFileSync(file, "utf8");
  for (const trigger of [
    "daily REVIEW.",
    "Stop",
    "Allow",
    "list workflows",
    "scroll down",
    "edit skill A",
    "browser close",
    "...",
    "",
  ]) {
    assert.ok(save("B | " + trigger + " | Changed", "B").retry, trigger);
  }
  assert.ok(save("a | New phrase | Third").retry);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.ok(save("New name | Updated phrase | Left | right", "A").saved);
  assert.equal(skillPrompt(directory, "Daily review"), undefined);
  assert.match(skillPrompt(directory, "updated phrase"), /Left \| right/);
});

test("a damaged file is never overwritten or interpreted as a skill", (t) => {
  const { directory, save, file } = profile(t);
  for (const data of ["{", "null", '[{"enabled":"true"}]']) {
    fs.writeFileSync(file, data);
    assert.throws(
      () => save("Example | Example check | Read"),
      /read saved skills/,
    );
    assert.throws(
      () => skillPrompt(directory, "Example check"),
      /read saved skills/,
    );
    assert.equal(fs.readFileSync(file, "utf8"), data);
  }
});

test("spoken spelling variants require one unambiguous trigger, including disabled skills", (t) => {
  const { directory, save } = profile(t);
  assert.ok(save("A | Organisation review | First").saved);
  const hear = (text) => skillPrompt(directory, text, { spoken: true });
  assert.match(hear("Organization review."), /First/);
  assert.equal(skillPrompt(directory, "Organization review"), undefined);
  assert.equal(hear("Organization review tomorrow"), undefined);
  manageSkill(directory, { action: "disable", name: "A" });
  assert.equal(hear("Organization review"), undefined);
  assert.ok(save("B | Organization review | Second").saved);
  assert.equal(hear("Organization review"), undefined);
  assert.equal(hear("Organisation review"), undefined);
  assert.match(skillPrompt(directory, "Organization review"), /Second/);
});

test("intent recognizes tasks and explicit names without treating discussion as invocation", (t) => {
  const { directory, save } = profile(t);
  save("Daily routine | Keka attendance | Check status only");
  save("Expenses | Review travel costs | Show totals");
  for (const input of [
    "Check my Keka attendance",
    "Could you please check my attendance on Keka?",
    "Run my daily routine skill",
    "Use the Keka attendance skill",
  ]) {
    for (const spoken of [true, false])
      assert.match(
        skillPrompt(directory, input, { spoken }),
        /Check status only/,
        input,
      );
  }
  assert.match(skillPrompt(directory, "Check my travel costs"), /Show totals/);
  for (const input of [
    "Don't check Keka attendance",
    "What is Keka attendance?",
    "Check Keka attendance and send it",
    "Explain the daily routine skill",
    "Keka attendance tomorrow",
  ])
    assert.equal(skillPrompt(directory, input), undefined);
  manageSkill(directory, { action: "disable", name: "Daily routine" });
  assert.equal(skillPrompt(directory, "Check my Keka attendance"), undefined);
});

test("explicit mentions load only an enabled skill", (t) => {
  const { directory, save } = profile(t);
  save("Daily routine | Keka attendance | Check status only");
  assert.match(skillPrompt(directory, "@daily-routine"), /Check status only/);
  assert.match(skillPrompt(directory, '@"Daily routine"'), /Check status only/);
  let ambiguous;
  assert.equal(
    skillPrompt(directory, "@unknown", {
      ambiguous: (names) => (ambiguous = names),
    }),
    undefined,
  );
  assert.deepEqual(ambiguous, []);
  manageSkill(directory, { action: "disable", name: "Daily routine" });
  assert.equal(skillPrompt(directory, "@daily-routine"), undefined);
});
