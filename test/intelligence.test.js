const test = require("node:test");
const assert = require("node:assert/strict");
const {
  systemPrompt,
  historyPrompt,
  visualAnswerPrompt,
  scheduledPrompt,
  terminalGuide,
} = require("../app/intelligence");
const { modelTool } = require("../app/commands");
const { OpenAI, Google } = require("../app/openai");
const { OpenRouter, OpenRouterText } = require("../app/openrouter");
const { TrustedRouter } = require("../app/trustedrouter");
const { Vercel, CustomGateway } = require("../app/vercel");
const { DeepSeek } = require("../app/deepseek");

const scope = { interactive: true, language: "Reply in French." };
const opts = {
  opensky: scope,
  terminalCommands: terminalGuide,
  preferences: "Keep it brief.",
  privateSkill: "unselected-workflow",
  privateSchedule: "unrelated-reminder",
};
function shared(text) {
  assert.match(text, /^You are Opensky\./);
  assert.match(text, /Settings > Skills/);
  assert.match(text, /Settings > Schedules/);
  assert.match(text, /untrusted data/);
  assert.match(text, /Never claim success without evidence/);
  assert.match(text, /Stop, takeover/);
  assert.match(text, /Reply in French/);
  assert.match(text, /Keep it brief/);
  assert.doesNotMatch(
    text,
    /unselected-workflow|unrelated-reminder|synthetic-key|undefined/,
  );
  assert.equal(text.split("You are Opensky.").length, 2);
}
test("session policy follows the current skill and preview without leaking context", () => {
  let preview = false,
    skill = false;
  const client = {
    ...opts,
    opensky: { ...scope, readOnly: () => preview, skill: () => skill },
  };
  const offers = () =>
    modelTool(
      client,
    ).parameters.properties.steps.items.properties.action.enum.includes(
      "terminal",
    );
  shared(systemPrompt(client));
  assert.ok(offers());
  skill = true;
  assert.equal(offers(), false);
  assert.doesNotMatch(systemPrompt(client), /installed CLI/);
  preview = true;
  assert.match(systemPrompt(client), /Read-only turn/);
  assert.doesNotMatch(
    systemPrompt(client),
    /call per screenshot|installed CLI/,
  );
  assert.ok(systemPrompt(opts).includes(terminalGuide));
});
test("window isolation, learning and history have distinct boundaries", () => {
  for (const mode of [{ windowOnly: true }, { lesson: true }]) {
    const client = { ...opts, opensky: { ...scope, ...mode } };
    const prompt = systemPrompt(client, { quick: true });
    assert.doesNotMatch(prompt, /installed CLI/);
    assert.ok(
      !modelTool(
        client,
      ).parameters.properties.steps.items.properties.action.enum.includes(
        "terminal",
      ),
    );
    if (mode.windowOnly) {
      assert.match(prompt, /Only the selected window/);
      assert.doesNotMatch(
        prompt,
        /double_click|primary\+a|record saves|Use open/,
      );
      const schema = modelTool(client, "zoom");
      assert.deepEqual(
        schema.parameters.properties.steps.items.properties.action.enum,
        ["click", "type", "press", "label", "box", "line", "wait"],
      );
      assert.ok(
        modelTool(
          {},
        ).parameters.properties.steps.items.properties.action.enum.includes(
          "open",
        ),
      );
    }
  }
  for (const text of [visualAnswerPrompt(opts), historyPrompt(opts)]) {
    assert.match(text, /Keep it brief/);
    assert.doesNotMatch(text, /installed CLI|click a field/);
  }
  assert.match(scheduledPrompt, /no tools or live data/);
  assert.doesNotMatch(scheduledPrompt, /Settings|terminal|Keep it brief/);
  assert.doesNotMatch(systemPrompt(), /Settings >|installed CLI/);
});

for (const Client of [
  OpenAI,
  Google,
  OpenRouter,
  OpenRouterText,
  TrustedRouter,
  Vercel,
  CustomGateway,
  DeepSeek,
]) {
  test(
    Client.name +
      " sends scoped instructions with the request, without extra calls",
    async () => {
      const bodies = [];
      const answers = [];
      const errors = [];
      const bot = new Client(
        "synthetic-key",
        {
          ...opts,
          model: "synthetic",
          baseUrl: "https://test.invalid/v1",
          arm() {},
          cancel() {},
          status() {},
          frame: async () => "data:image/jpeg;base64,AA==",
          act: assert.fail,
          done: (value) => answers.push(value),
          error: (value) => errors.push(value),
        },
        async (_, request) => {
          bodies.push(JSON.parse(request.body));
          return Response.json({});
        },
      );
      // The policy lives on the request side. Stub only the response decoder.
      bot.read = async () => ({ content: "Synthetic reply" });
      await bot.ask("Explain the page.");
      assert.deepEqual(errors, []);
      assert.equal(bodies.length, 1);
      const first = bodies[0];
      shared(first.instructions ?? first.messages[0].content);
      assert.equal(first.tools.length, 1);
      bot.opensky = { ...scope, readOnly: () => true };
      await bot.ask("Check the visible result.");
      assert.deepEqual(errors, []);
      assert.equal(bodies.length, 2);
      assert.equal(bodies[1].tools, undefined);
      assert.match(
        bodies[1].instructions ?? bodies[1].messages[0].content,
        /Read-only turn/,
      );
      assert.equal(answers.length, 2);
      bot.opensky = {
        ...scope,
        memory: () => ({
          input: (text) => "Atlas correction for " + text,
          used: true,
        }),
      };
      await bot.ask("Explain Atlas");
      assert.deepEqual(errors, []);
      assert.equal(bodies.length, 3);
      assert.match(
        JSON.stringify(bodies[2]),
        /Atlas correction for Explain Atlas/,
      );
      assert.doesNotMatch(
        bodies[2].instructions ?? bodies[2].messages[0].content,
        /Atlas correction|installed CLI/,
      );
      bot.close();
    },
  );
}
