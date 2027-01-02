const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Memory } = require("../app/memory");
const { memoryInput, terminalEnabled } = require("../app/intelligence");
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-memory-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => b.reverse().toString(),
  };
  const open = (mode = "chatgpt", url = "") =>
    new Memory(dir, storage, mode, url);
  return { dir, storage, open };
}
test("a short correction belongs to the prior app, never to a quoted reply", (t) => {
  const { open } = fixture(t);
  const m = on(open()),
    session = m.session();
  turn(session, "Launch Atlas", "Open the website.");
  turn(session, "No, I meant the desktop app.", "OK");
  assert.match(open().session().input("Open Atlas"), /desktop app/);
  assert.doesNotMatch(open().session().input("Open Notes"), /desktop app/);
  assert.doesNotMatch(open().session().input("Open Atlassian"), /desktop app/);
  assert.match(open().session().input("Open ATLAS, please."), /desktop app/);
  turn(session, "Remember that I like red", "", "interrupted");
  session.finish("Reply", "reply", "Remember that I like blue");
  turn(session, "Tell me a story", "When I say Atlas, I mean the website");
  assert.equal(m.list().notes.length, 1);
  assert.equal(
    m.list().notes[0].body,
    "When I say Atlas, I mean the desktop app.",
  );
});

test("restricted contexts bypass memory and disabled recall takes effect immediately", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  change(m, "note", "Answer briefly");
  const session = m.session();
  for (const extra of [
    { lesson: true },
    { windowOnly: true },
    { readOnly: () => true },
    { skill: () => true },
    { interactive: false },
  ]) {
    const client = {
      opensky: { interactive: true, memory: () => session, ...extra },
    };
    assert.equal(memoryInput(client, "Ask"), "Ask");
    assert.equal(memoryInput(client), undefined);
  }
  assert.match(session.input("Ask"), /Answer briefly/);
  change(m, "recall", false);
  session.finish("Late reply");
  assert.equal(m.list().chats.length, 0);
  assert.equal(session.voice(), "");
  assert.equal(open().session().input("Ask"), "Ask");
});

function change(service, action, value, id) {
  service.change({ revision: service.list().revision, action, value, id });
}
function on(m) {
  change(m, "save", true);
  change(m, "recall", true);
  return m;
}
function turn(session, ask, answer = "Response", outcome) {
  const prompt = session.input(ask);
  session.finish(answer, outcome);
  return prompt;
}
function recalled(session, ask) {
  const prompt = session.input(ask);
  assert.ok(prompt.endsWith("\nCurrent user request follows.\n" + ask));
  return JSON.parse(prompt.split("\n")[1]);
}

for (const gap of [
  "discarded request",
  "filtered response",
  "superseded request",
]) {
  test(`a short correction cannot cross a ${gap} after Open Atlas`, (t) => {
    const { open } = fixture(t);
    const m = on(open());
    const session = m.session();
    turn(session, "Open Atlas");
    session.input("Open Mercury");
    if (gap === "discarded request") session.discard();
    if (gap === "filtered response")
      session.finish("Synthetic password prompt");
    // With no finish or discard, the next input supersedes Mercury.
    const fix = "No, I meant the desktop app";
    turn(session, fix);

    const cold = open();
    const [{ id }] = cold.list().chats;
    assert.deepEqual(
      cold.detail(id).turns.map((t) => t.ask),
      ["Open Atlas", fix],
    );
    assert.deepEqual(cold.list().notes, []);
    assert.doesNotMatch(
      cold.session().input("Open Atlas"),
      /desktop app|Mercury/,
    );
    assert.equal(cold.session().input("Open Mercury"), "Open Mercury");
  });
}

test("Continue after restart cannot reconstruct adjacency from a chat with a missing turn", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const session = m.session();
  turn(session, "Open Atlas");
  session.input("Open Mercury");
  session.discard();
  const cold = open();
  change(cold, "resume", undefined, cold.list().chats[0].id);
  const prompt = turn(cold.session(), "No, I meant the desktop app");
  assert.match(prompt, /Open Atlas/);
  assert.doesNotMatch(prompt, /Mercury/);
  assert.deepEqual(open().list().notes, []);
});

test("a new adjacent pair can teach a correction after a gap and a normal provider reset", (t) => {
  const { open } = fixture(t);
  const session = on(open()).session();
  turn(session, "Open Atlas");
  session.input("Open Mercury");
  session.discard();
  turn(session, "Open Venus");
  // Providers also interrupt before a follow-up, with no turn pending.
  session.discard();
  turn(session, "No, I meant the desktop app");
  const cold = open();
  assert.deepEqual(
    cold.list().notes.map((n) => n.body),
    ["When I say Venus, I mean the desktop app"],
  );
  assert.match(cold.session().input("Launch Venus"), /desktop app/);
  assert.doesNotMatch(cold.session().input("Open Atlas"), /desktop app/);
});

for (const [first, last] of [
  ["English", "Hindi"],
  ["Hindi", "English"],
]) {
  test(`after reload only ${last} is recalled when it replaces ${first} for answers`, (t) => {
    const { open } = fixture(t);
    const m = on(open());
    const earlier = "I prefer answers in " + first;
    const latest = "I prefer answers in " + last;
    turn(m.session(), earlier);
    assert.equal(turn(m.session(), latest), latest);
    const cold = open();
    assert.equal(cold.list().chats.length, 2);
    assert.deepEqual(recalled(cold.session(), "Describe the sky").preferences, [
      latest,
    ]);
    // A word that scores highly in the older note cannot revive it.
    const question = "Describe the history of " + first;
    assert.deepEqual(recalled(cold.session(), question).preferences, [latest]);
    const voice = cold.session().voice();
    assert.ok(voice.includes(latest));
    assert.ok(!voice.includes(earlier));
  });
}

test("a clear language change, edit or restatement takes precedence without losing a manual note", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const english = "I prefer answers in English";
  const hindi = "I prefer answers in Hindi";
  const ask = "Describe the sky";
  const preferences = () => recalled(open().session(), ask).preferences;
  change(m, "note", english);
  const { id } = m.list().notes[0];
  turn(m.session(), hindi);
  assert.deepEqual(preferences(), [hindi]);
  turn(m.session(), english);
  assert.deepEqual(preferences(), [english]);
  turn(m.session(), hindi);
  const edited = "I prefer my responses in Français.";
  change(m, "note", edited, id);
  assert.deepEqual(preferences(), [edited]);
  change(m, "clear");
  assert.deepEqual(open().list().notes, [{ id, body: edited }]);
});

test("a scoped language preference cannot replace the default or erase an unrelated note", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const scoped = "I prefer answers in Hindi for work";
  const general = "I prefer answers in English.";
  turn(m.session(), "I prefer answers in Spanish");
  turn(m.session(), general);
  turn(m.session(), scoped);
  change(m, "note", "Use metric units");
  const cold = open();
  const before = fs.readFileSync(cold.file);
  assert.deepEqual(recalled(cold.session(), "Describe the sky").preferences, [
    "Use metric units",
    scoped,
    general,
  ]);
  assert.deepEqual(fs.readFileSync(cold.file), before);
});

test("answer language leaves formatting, other preferences and launch history independent", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  turn(m.session(), "I prefer answers in English");
  turn(m.session(), "I prefer metric units");
  turn(m.session(), "Remember that I prefer replies in Spanish.");
  turn(m.session(), "I prefer answers in bullet points");
  turn(m.session(), "Open Atlas", "", "changed");
  turn(m.session(), "Open Atlas", "Which Atlas?");
  turn(m.session(), "Explain the Atlas project timeline");
  const cold = open();
  const { preferences, related } = recalled(cold.session(), "Open Atlas");
  assert.deepEqual(preferences, [
    "I prefer answers in bullet points",
    "I prefer replies in Spanish.",
    "I prefer metric units",
  ]);
  assert.equal(related.length, 1);
  assert.equal(related[0].question, "Open Atlas");
  assert.match(related[0].caution, /target changed/);
});

test("a reply cannot hide the target-change caution on a repeated launch after restart", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const ask = "Open Atlas";
  turn(m.session(), ask, "", "changed");
  turn(m.session(), ask, "Which Atlas?");
  const cold = open();
  const { id } = cold.list().chats[0];
  const { related } = recalled(cold.session(), ask);
  assert.equal(related.length, 1);
  assert.equal(related[0].question, ask);
  assert.match(related[0].caution, /target changed.*Never replay an old click/);
  assert.doesNotMatch(JSON.stringify(related), /Which Atlas/);
  const [clarification] = cold.detail(id).turns;
  assert.equal(clarification.answer, "Which Atlas?");
  assert.equal(clarification.status, "reply");
  assert.equal(clarification.caution, "changed");
  change(cold, "resume", undefined, id);
  const { selectedChat } = recalled(cold.session(), ask);
  assert.equal(selectedChat[0].reply, "Which Atlas?");
  assert.match(selectedChat[0].caution, /target changed/);
  assert.equal(cold.list().chats.length, 2);
});

test("only progress on the same request retires a caution, and a later failure starts a new one", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const ask = "Open Atlas";
  turn(m.session(), ask, "", "changed");
  turn(m.session(), ask, "Done");
  turn(m.session(), "Open Atlas Reports", "Done", "progress");
  turn(m.session(), "Explain the Atlas project timeline");
  const pending = recalled(open().session(), ask).related;
  assert.equal(pending.length, 1);
  assert.match(pending[0].caution, /target changed/);
  const verified = m.session();
  turn(verified, ask, "Done", "progress");
  assert.deepEqual(recalled(open().session(), ask).related, [
    { question: ask },
  ]);
  turn(verified, ask, "Which Atlas?");
  const resolved = open();
  assert.deepEqual(recalled(resolved.session(), ask).related, [
    { question: ask },
  ]);
  assert.equal(
    resolved.detail(resolved.list().chats[0].id).turns.at(-1).caution,
    undefined,
  );
  turn(m.session(), ask, "", "uncertain");
  turn(m.session(), ask, "Which Atlas?");
  const [latest] = recalled(open().session(), ask).related;
  assert.match(latest.caution, /Do not duplicate/);
  assert.doesNotMatch(latest.caution, /target changed/);
});

test("older archives keep their original outcome order and deleting the source removes the caution", (t) => {
  const { open, storage } = fixture(t);
  const m = on(open());
  const ask = "Open Atlas";
  turn(m.session(), ask, "", "changed");
  const { id } = m.list().chats[0];
  turn(m.session(), ask, "Which Atlas?");
  const legacy = JSON.parse(storage.decryptString(fs.readFileSync(m.file)));
  for (const c of legacy.chats) for (const turn of c.turns) delete turn.order;
  const data = storage.encryptString(JSON.stringify(legacy));
  fs.writeFileSync(m.file, data);
  const cold = open();
  assert.match(
    recalled(cold.session(), ask).related[0].caution,
    /target changed/,
  );
  assert.deepEqual(fs.readFileSync(m.file), data);
  change(cold, "delete", undefined, id);
  const after = open();
  assert.deepEqual(recalled(after.session(), ask).related, [{ question: ask }]);
  assert.equal(
    after.detail(after.list().chats[0].id).turns[0].answer,
    "Which Atlas?",
  );
});

test("continuing an older chat cannot resurrect a resolved caution", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const ask = "Open Atlas";
  turn(m.session(), ask, "", "changed");
  const { id } = m.list().chats[0];
  turn(m.session(), ask, "Done", "progress");
  change(m, "resume", undefined, id);
  turn(m.session(), "Explain the Atlas project timeline");
  assert.deepEqual(recalled(open().session(), ask).related, [
    { question: ask },
  ]);
});

test("an app name alone cannot bring an unrelated question into a launch after restart", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const timeline = "Explain the Atlas project timeline";
  turn(m.session(), timeline);
  const cold = open();
  const launch = cold.session();
  assert.equal(launch.input("Open Atlas"), "Open Atlas");
  assert.equal(launch.used, false);
  assert.match(cold.session().input("Summarize the Atlas project"), /timeline/);
});

test("a launch recalls its correction and caution without other tasks or similarly named targets", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const session = m.session();
  turn(session, "Launch Atlas", "", "changed");
  turn(session, "No, I meant the desktop app.");
  turn(m.session(), "Explain the Atlas project timeline");
  turn(m.session(), "Open Atlas Reports");
  const cold = open();
  for (const ask of ["Open Atlas", "Please switch to ATLAS.", "Go to Atlas"]) {
    const prompt = cold.session().input(ask);
    assert.match(prompt, /When I say Atlas, I mean the desktop app/);
    assert.match(prompt, /The target changed/);
    assert.doesNotMatch(prompt, /timeline|Reports/);
  }
});

for (const name of ["AI", "X", "Box"]) {
  test(
    "exact launch and correction outrank unrelated notes for " + name,
    (t) => {
      const { open } = fixture(t);
      const m = on(open());
      const ask = "Open " + name;
      const session = m.session();
      turn(session, ask, "", "changed");
      turn(session, "No, I meant the desktop app.");
      for (let i = 0; i < 6; i++) change(m, "note", "Another note " + i);
      const cold = open();
      for (const text of [ask, "Please launch " + name.toLowerCase() + "."]) {
        const quote = recalled(cold.session(), text);
        assert.equal(quote.related[0]?.question, ask);
        assert.match(quote.related[0].caution, /target changed/);
        assert.match(quote.preferences[0], /desktop app/);
        assert.equal(quote.preferences.length, 6);
      }
      for (const other of [ask + "ware", ask + " Suite", "Open Mail"])
        assert.doesNotMatch(
          cold.session().input(other),
          /desktop app|target changed/,
        );
    },
  );
}

test("multiword launch targets need the same intent even when several words match", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  turn(m.session(), "Explain how to launch North Star");
  turn(m.session(), "Launch North Star Studio");
  for (const ask of ["Launch North Star", "Could you open North Star?"])
    assert.equal(m.session().input(ask), ask);
});

test("capture and recall require separate opt-ins, including after a restart", (t) => {
  const { open, dir } = fixture(t);
  const m = open();
  const q = "Describe the garden plan";
  turn(m.session(), q);
  assert.deepEqual(fs.readdirSync(dir), []);
  change(m, "save", true);
  turn(m.session(), q, "List of tulips");
  const cold = open();
  assert.equal(cold.list("TULIPS").chats.length, 1);
  assert.equal(cold.session().input(q), q);
  assert.ok(!fs.readFileSync(cold.file).includes(q));
  change(cold, "recall", true);
  const quote = open().session().input(q);
  assert.match(quote, /Quoted memory/);
  assert.doesNotMatch(quote, /List of tulips/);
  assert.equal(
    open().session().input("Explain a bicycle"),
    "Explain a bicycle",
  );
  for (const other of [
    open("google"),
    open("here"),
    open("custom", "https://one.invalid"),
  ]) {
    assert.equal(other.session().input(q), q);
    assert.deepEqual(other.list().chats, []);
  }
  const server = on(open("custom", "https://one.invalid"));
  turn(server.session(), q);
  assert.deepEqual(open("custom", "https://two.invalid").list().chats, []);
});
test("continue is explicit, bounded and cannot replay earlier answers or make them preferences", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const first = m.session();
  for (let i = 0; i < 44; i++)
    turn(first, "Question number " + i, "Remember that reply number " + i);
  const { id } = m.list().chats[0];
  assert.equal(m.detail(id).turns.length, 40);
  assert.deepEqual(m.list().notes, []);
  change(m, "rename", "Garden plans", id);
  change(m, "resume", undefined, id);
  const second = m.session();
  const prompt = turn(second, "Summarize this");
  assert.match(prompt, /reply number 43/);
  assert.doesNotMatch(prompt, /reply number 39/);
  assert.equal(m.list().chats.length, 1);
  assert.equal(m.detail(id).title, "Garden plans");
  assert.equal(open().detail(id).turns.at(-1).ask, "Summarize this");
  const stale = m.session();
  stale.input("New turn");
  change(m, "delete", undefined, id);
  stale.finish("Late reply");
  assert.throws(() => change(m, "resume", undefined, id));
  assert.deepEqual(open().list().chats, []);
});
test("Continue attaches answers once even without saving or a direct voice transcript", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  turn(m.session(), "Which fruit?", "Pineapple");
  change(m, "save", false);
  const { id } = m.list().chats[0];
  for (const direct of [false, true]) {
    change(m, "resume", undefined, id);
    const session = m.session();
    const input = () =>
      direct ? session.voice() : session.input("Tell me more");
    assert.match(input(), /Pineapple/);
    session.finish("Tropical");
    assert.doesNotMatch(input(), /Pineapple/);
  }
  assert.equal(m.detail(id).turns.length, 1);
});

for (const [kind, skipped] of [
  ["filtered", "Explain what a password is."],
  ["oversized", "x".repeat(4001)],
]) {
  test("Continue expires on the first " + kind + " request", (t) => {
    const { open } = fixture(t);
    const m = on(open());
    turn(m.session(), "Which fruit?", "Pineapple");
    const { id } = m.list().chats[0];
    for (const save of [true, false]) {
      change(m, "save", save);
      for (const direct of [true, false]) {
        change(m, "resume", undefined, id);
        const session = m.session();
        assert.equal(session.input(skipped), skipped);
        session.finish("Skipped");
        const ask = direct
          ? "Describe flowers"
          : save
            ? "Draw trees"
            : "Name colours";
        assert.equal(
          direct ? session.voice() : session.input(ask),
          direct ? "" : ask,
        );
        assert.equal(session.used, false);
        session.finish("Petals", "reply", direct ? ask : undefined);
        assert.equal(open().detail(id).turns.length, 1);
      }
    }
    assert.equal(open().list().chats.length, 3);
  });
}

for (const kind of ["edit", "add", "legacy"]) {
  test(
    "one normalized note survives " +
      kind +
      " and forgetting it survives reload",
    (t) => {
      const { open, storage } = fixture(t);
      const m = on(open());
      change(m, "note", "Use metres");
      change(m, "note", "Use kilometres");
      if (kind === "edit") {
        change(m, "note", "Use feet");
        change(m, "note", "Use metres", m.list().notes[0].id);
      } else if (kind === "add") {
        change(m, "note", "  Use metres  ");
        change(m, "note", "USE   metres");
      } else {
        turn(m.session(), "Remember that I prefer tea");
        const data = JSON.parse(storage.decryptString(fs.readFileSync(m.file)));
        data.notes[0].body = "Use metres";
        fs.writeFileSync(m.file, storage.encryptString(JSON.stringify(data)));
      }
      const reloaded = open();
      assert.equal(reloaded.list().notes.length, 2);
      change(reloaded, "clear");
      const note = reloaded.list().notes.find((n) => /\bmetres$/i.test(n.body));
      assert.ok(note);
      change(reloaded, "forget", undefined, note.id);
      assert.deepEqual(recalled(open().session(), "Units").preferences, [
        "Use kilometres",
      ]);
    },
  );
}

test("first-person corrections replace older meanings, persist and can be edited or forgotten", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  turn(m.session(), "When I say Atlas, I mean the website.");
  turn(m.session(), "Whenever I say Atlas, I mean the desktop app.");
  const notes = m.list().notes;
  assert.equal(notes.length, 1);
  const quote = open().session().input("Open Atlas");
  assert.match(quote, /desktop app/);
  assert.doesNotMatch(quote, /website/);
  assert.doesNotMatch(m.session().input("List recipes"), /Atlas/);
  change(m, "note", "I prefer metric units", notes[0].id);
  change(m, "clear");
  assert.match(open().session().input("Unit system"), /metric/);
  change(m, "forget", undefined, notes[0].id);
  assert.equal(m.session().voice(), "");
  turn(m.session(), "Remember that I like short answers");
  change(m, "delete", undefined, m.list().chats[0].id);
  assert.deepEqual(open().list().notes, []);
});
test("guard failures give future cautions without storing raw error details or repeating actions", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  for (const [status, caution] of [
    ["changed", /original control/],
    ["uncertain", /Do not duplicate/],
    ["stalled", /stalled/],
    ["interrupted", /interrupted/],
  ]) {
    const query = "Inspect invoice " + status;
    turn(m.session(), query, "", status);
    const cold = open();
    const recall = cold.session();
    const client = {
      opensky: { interactive: true, memory: () => recall },
      terminalCommands: true,
    };
    assert.match(memoryInput(client, query), caution);
    assert.equal(terminalEnabled(client), false);
    for (const restriction of ["readOnly", "skill"]) {
      client.opensky[restriction] = () => true;
      assert.equal(memoryInput(client, query), query);
      delete client.opensky[restriction];
    }
  }
  change(m, "erase");
  assert.deepEqual(open().list().chats, []);
  assert.equal(open().list().recall, false);
});
test("voice transcript, cancelled and sensitive turns, disabled saving and provider-only answers", (t) => {
  const { open } = fixture(t);
  const m = on(open()),
    s = m.session();
  for (const secret of [
    "password example",
    "secret token",
    "OTP 123456",
    "sk-abcdefghijklmnop",
    "data:image/png;base64,123",
    "api_key example",
  ]) {
    turn(s, secret);
    turn(s, "question", secret);
    assert.throws(() => change(m, "note", secret));
  }
  s.input("cancelled");
  s.discard();
  s.finish("leftover");
  s.finish("provider caption");
  s.finish("उत्तर", "reply", "मौसम का विवरण");
  assert.equal(m.detail(m.list().chats[0].id).turns.length, 1);
  change(m, "save", false);
  turn(m.session(), "New question");
  assert.equal(open().list().chats.length, 1);
});
test("unavailable encryption, invalid schema, stale writes and failed replacements fail closed", (t) => {
  const { open, storage } = fixture(t);
  const m = on(open());
  const stale = m.list().revision;
  turn(m.session(), "Local test");
  assert.throws(() => m.change({ action: "erase", revision: stale }));
  for (const [action, value] of [
    ["save", "yes"],
    ["__proto__", true],
    ["note", ""],
    ["note", "a".repeat(481)],
  ])
    assert.throws(() => change(m, action, value));
  const original = fs.readFileSync(m.file);
  m.write = () => {
    throw Error("No space");
  };
  turn(m.session(), "Failed turn");
  assert.equal(m.list().failed, true);
  assert.deepEqual(fs.readFileSync(m.file), original);
  assert.equal(open().list().chats.length, 1);
  storage.getSelectedStorageBackend = () => "basic_text";
  assert.throws(() => open());
  delete storage.getSelectedStorageBackend;
  for (const data of [
    "broken",
    JSON.stringify({ ...m.state, version: 2 }),
    JSON.stringify({ ...m.state, scope: "other" }),
    JSON.stringify(m.state, (key, v) => (key === "order" ? -1 : v)),
  ]) {
    const bytes = storage.encryptString(data);
    fs.writeFileSync(m.file, bytes);
    assert.throws(() => open());
    assert.deepEqual(fs.readFileSync(m.file), bytes);
  }
});
test("recall questions and incomplete reminders stay in history only", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const prompts = [
    "Remember that",
    "Remember that.",
    "Please remember what we discussed yesterday",
    "Remember that I prefer",
    "Remember that I use.",
    "Remember that I prefer answers in",
    "Remember our last conversation",
    "Remember to open Notes",
  ];
  for (const ask of prompts) turn(m.session(), ask);
  const cold = open();
  assert.equal(cold.list().chats.length, prompts.length);
  assert.deepEqual(cold.list().notes, []);
  assert.equal(cold.session().input("Describe flowers"), "Describe flowers");
  for (const ask of [
    "Remember that I use metres",
    "Remember I like tea",
    "Please remember that my timezone is UTC",
  ])
    turn(cold.session(), ask);
  assert.deepEqual(recalled(open().session(), "Describe flowers").preferences, [
    "my timezone is UTC",
    "I like tea",
    "I use metres",
  ]);
});

test("generated titles keep complete emoji at the archive boundary", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  const prefix = "a ".repeat(47);
  for (const [head, emoji, expected] of [
    [prefix + "a", "😀", prefix + "a"],
    [prefix, "😀", prefix + "😀"],
    [prefix, "👩‍💻", prefix.trimEnd()],
  ]) {
    const ask = head + emoji + " and more";
    turn(m.session(), ask);
    const cold = open();
    const { id, title } = cold.list().chats[0];
    assert.ok(title.isWellFormed());
    assert.equal(title, expected);
    assert.equal(cold.detail(id).turns[0].ask, ask);
  }
});

test("a full notebook reports a skipped preference, still saves chats and recovers after deletion", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  for (let i = 0; i < 40; i++) change(m, "note", "Sample note " + i);
  const original = m.list().notes;
  const ask = "Remember that I use metres";
  const attempt = (memory) => {
    const session = memory.session();
    session.input(ask);
    return session.finish("Sample answer");
  };
  assert.equal(attempt(m), "full");
  const cold = open();
  assert.equal(cold.list().full, true);
  assert.equal(cold.list().failed, false);
  assert.deepEqual(cold.list().notes, original);
  assert.equal(cold.list().chats[0].title, ask);
  change(cold, "note", "Updated", original[0].id);
  change(cold, "forget", undefined, original[1].id);
  assert.equal(cold.list().full, false);
  assert.equal(attempt(cold), undefined);
  assert.equal(attempt(cold), undefined);
  assert.equal(open().list().notes.length, 40);
  assert.match(open().session().input("Which units?"), /I use metres/);
});

test("retention is bounded and an older conversation cannot recreate a forgotten note", (t) => {
  const { open } = fixture(t);
  const m = on(open());
  turn(m.session(), "Remember that I prefer brief replies");
  for (let i = 0; i < 60; i++) turn(m.session(), "New chat " + i);
  assert.equal(m.list().chats.length, 60);
  assert.deepEqual(m.list().notes, []);
});
