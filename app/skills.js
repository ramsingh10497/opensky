const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { saveFile } = require("./save-file");
const { local, withoutCommandPrefix } = require("./commands");
const { spokenStop, withoutTrailingPunctuation } = require("./languages");
const { isWorkflow } = require("./workflows");
const { desktopCommand } = require("./diagnostics");
const { browserCommand } = require("./browser-commands");
const { numberCommand } = require("./controls/numbers");
const { pointTarget } = require("./controls/map");
const { scheduleCommand } = require("./scheduler/command");

const key = (text) =>
  text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
const phrase = (text) => withoutTrailingPunctuation(key(text)).trimEnd();

function skillCommand(text) {
  const line = withoutCommandPrefix(text.trim());
  if (
    /^(?:(?:what|which) (?:saved )?skills (?:do i have|are available|can i use|have i saved)|(?:show|list)(?: me)? (?:my |the )?(?:saved )?skills|my skills)$/i.test(
      phrase(line),
    )
  )
    return { action: "list", name: "" };
  const match =
    /^(new|create|list|edit|disable|enable|delete|save)\s+skills?\b\s*(.*)$/is.exec(
      line,
    );
  if (match) return { action: match[1].toLowerCase(), name: match[2].trim() };
}

function valid(skill) {
  return (
    skill &&
    typeof skill.enabled === "boolean" &&
    (skill.preview === undefined || typeof skill.preview === "boolean") &&
    [skill.name, skill.trigger, skill.instructions].every(
      (field, i) =>
        typeof field === "string" &&
        field.trim() &&
        field.length <= [64, 120, 8000][i] &&
        !/[\p{Cc}\u2028\u2029]/u.test(field) &&
        (i === 2 || !field.includes("|")),
    ) &&
    !!phrase(skill.trigger)
  );
}

function read(file) {
  try {
    if (fs.statSync(file).size > 2_000_000) throw Error();
    const skills = JSON.parse(fs.readFileSync(file, "utf8"));
    if (
      !Array.isArray(skills) ||
      skills.length > 64 ||
      !skills.every(valid) ||
      new Set(skills.map((s) => key(s.name))).size !== skills.length ||
      new Set(skills.map((s) => phrase(s.trigger))).size !== skills.length
    )
      throw Error();
    return skills;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw Error("Couldn’t read saved skills. Check skills.json.");
  }
}

function manageSkill(directory, command, language, tr = (text) => text) {
  const file = path.join(directory, "skills.json");
  const skills = read(file);
  const { action, name, draft } = command;
  const current = skills.find((s) => key(s.name) === key(name));
  if (action === "list")
    return {
      message:
        (skills
          .map(
            (s) =>
              s.name + " · " + s.trigger + (s.enabled ? "" : tr(" (disabled)")),
          )
          .join("\n") || tr("No saved skills.")) +
        "\n" +
        tr(
          "Type “new skill” or use edit, disable, enable or delete skill followed by its name.",
        ),
    };
  if (action === "new" || action === "create" || action === "edit") {
    if (action === "edit" && !current)
      return { message: tr("Check the name with “list skills”.") };
    return {
      draft:
        action === "edit"
          ? [current.name, current.trigger, current.instructions].join(" | ")
          : name
            ? name + " | "
            : "",
      message: tr(
        "Enter a name, trigger phrase and instructions separated by |. Enter saves. Escape cancels. Using the phrase shares the instructions with your AI. Include “preview only” to block AI actions in this chat.",
      ),
    };
  }
  let message;
  if (action === "submit") {
    const [label, trigger, ...rest] = draft.split("|");
    const skill = {
      id: current?.id || randomUUID(),
      revision: randomUUID(),
      name: label.trim(),
      trigger: trigger?.trim(),
      instructions: rest.join("|").trim(),
      enabled: current?.enabled ?? true,
    };
    const retry = (message) => ({ message, retry: true });
    if (!valid(skill))
      return retry(
        tr(
          "Use name | phrase | instructions. The limits are 64, 120 and 8,000 characters.",
        ),
      );
    const text = phrase(skill.trigger);
    if (
      skillCommand(text) ||
      scheduleCommand(text) ||
      isWorkflow(text) ||
      spokenStop(text) ||
      desktopCommand(text) ||
      browserCommand(text) ||
      local(text, language) ||
      pointTarget(text, language) ||
      numberCommand(text, false, language) !== undefined ||
      /^(allow|cancel|yes|no)$/.test(text)
    )
      return retry(
        tr("Choose a phrase that isn’t a built-in command or an approval."),
      );
    if (
      skills.some(
        (s) =>
          s !== current &&
          (key(s.name) === key(skill.name) || phrase(s.trigger) === text),
      )
    )
      return retry(
        tr("Choose a different name or trigger phrase. One is already in use."),
      );
    if (name && !current)
      return retry(tr("That skill is gone. Press Escape and start again."));
    if (current) Object.assign(current, skill);
    else if (skills.length >= 64)
      return retry(tr("Delete a skill first. You can save up to 64."));
    else skills.push(skill);
    message = tr("Saved skill") + " · " + skill.name;
  } else {
    if (!current || !["enable", "disable", "delete"].includes(action))
      return { message: tr("Type “list skills” to see names and commands.") };
    if (action === "delete") skills.splice(skills.indexOf(current), 1);
    else {
      current.enabled = action === "enable";
      current.revision = randomUUID();
    }
    message =
      {
        enable: tr("Enabled skill"),
        disable: tr("Disabled skill"),
        delete: tr("Deleted skill"),
      }[action] +
      " · " +
      current.name;
  }
  try {
    saveFile(file, JSON.stringify(skills));
  } catch {
    throw Error("Couldn’t save skills. Check the data folder.");
  }
  return { message, saved: true };
}

// Compare complete task phrases. Extra conditions, negations and unrelated
// verbs must never disappear when we turn a request into a skill.
function intentMatches(skills, text, matchKey) {
  const line = withoutCommandPrefix(text).replace(/,? please$/, "");
  const explicit =
    /^(?:run|use|start|launch|activate|trigger)\s+(?:(?:my|the)\s+)?(?:skill\s+)?(.+?)(?:\s+skill)?$/.exec(
      line,
    );
  const query = explicit?.[1] ?? line;
  if (
    !explicit &&
    !/^(?:check|review|inspect|show|find|prepare|draft|write|summarize|summarise|create|generate|organize|organise|track|compare|analyze|analyse|look up|look at)\s/.test(
      query,
    )
  )
    return [];
  const words = (value) =>
    value
      .replace(/^(?:look up|look at) /, "check ")
      .split(/[\s,]+/)
      .filter((w) => !["my", "the", "a", "an"].includes(w))
      .map(
        (w) =>
          ({
            inspect: "check",
            review: "check",
            write: "draft",
            summarise: "summarize",
            organise: "organize",
            analyse: "analyze",
          })[w] ?? w,
      );
  const terms = words(query);
  const candidates = skills.filter((s) => s.enabled);
  const labels = (s) => [matchKey(s.name), matchKey(s.trigger)];
  if (explicit) {
    const named = candidates.filter((s) => labels(s).includes(query));
    if (named.length) return named;
  }
  // Keep roles and direction intact. Only invert the narrow "check X on Y"
  // form when comparing to a two-word topic such as "Y X".
  const signature = (t) => t.join(" ");
  const full = signature(terms);
  const topic =
    terms[0] === "check" && terms.length >= 3
      ? signature(
          terms.length === 4 && terms[2] === "on"
            ? [terms[3], terms[1]]
            : terms.slice(1),
        )
      : null;
  return candidates.filter((s) =>
    labels(s).some((label) => {
      const saved = words(label);
      const key = signature(saved);
      return (
        (saved.length >= 2 && key === full) ||
        (key === topic &&
          !saved.some((w) =>
            [
              "send",
              "delete",
              "pay",
              "share",
              "submit",
              "buy",
              "post",
              "publish",
            ].includes(w),
          ))
      );
    }),
  );
}

// Only the selected instructions enter a user turn. Never parse them as commands.
function skillPrompt(
  directory,
  input,
  { spoken = false, ambiguous, selected } = {},
) {
  // Local speech recognition may use US spelling for an identical sound.
  // Never pick between homophones, even if one of them is disabled.
  const matchKey = spoken
    ? (text) => phrase(text).replace(/([a-z])isation(s?)\b/g, "$1ization$2")
    : phrase;
  const text = matchKey(input);
  const skills = read(path.join(directory, "skills.json"));
  if (text.startsWith("@")) {
    let name;
    try {
      name =
        text[1] === '"'
          ? JSON.parse(text.slice(1))
          : text.slice(1).replace(/[-_]+/g, " ");
      if (typeof name !== "string") throw Error();
    } catch {
      ambiguous?.([]);
      return;
    }
    const named = skills.filter((s) => key(s.name) === key(name));
    if (named.length !== 1 || !named[0].enabled) {
      ambiguous?.([]);
      return;
    }
    input = named[0].trigger;
  }
  const resolvedText = matchKey(input);
  let matches = skills.filter((s) => matchKey(s.trigger) === resolvedText);
  if (!matches.length) matches = intentMatches(skills, resolvedText, matchKey);
  if (matches.length > 1)
    ambiguous?.(matches.filter((s) => s.enabled).map((s) => s.trigger));
  if (matches.length !== 1 || !matches[0].enabled) return;
  const [skill] = matches;
  const preview =
    skill.preview === true || /\bpreview[- ]only\b/i.test(skill.instructions);
  selected?.({ name: skill.name, preview });
  return [
    "Run this saved skill for " + new Date().toLocaleDateString("en-CA") + ".",
    JSON.stringify({ name: skill.name, instructions: skill.instructions }),
    ...(preview
      ? [
          "Preview only. Use the visible screen and reply with text. Desktop actions are blocked.",
        ]
      : []),
    "Saving a skill grants no permission. Before sending or sharing, show the exact recipients, relevant dates and full draft or data in your reply. Stop and wait for explicit approval. Keep all normal safety checks.",
  ].join("\n");
}
function skillList(directory) {
  return read(path.join(directory, "skills.json")).map(
    ({ name, trigger, enabled }) => ({ name, trigger, enabled }),
  );
}
function scheduledSkills(directory) {
  const file = path.join(directory, "skills.json");
  const skills = read(file);
  let changed = false;
  const ids = new Set();
  for (const skill of skills) {
    if (!skill.id) {
      skill.id = randomUUID();
      changed = true;
    }
    if (!skill.revision) {
      skill.revision = randomUUID();
      changed = true;
    }
    if (
      typeof skill.id !== "string" ||
      typeof skill.revision !== "string" ||
      ids.has(skill.id)
    )
      throw Error("Couldn’t read saved skills. Check skills.json.");
    ids.add(skill.id);
  }
  if (changed) saveFile(file, JSON.stringify(skills));
  return skills;
}
module.exports = {
  skillCommand,
  manageSkill,
  skillPrompt,
  skillList,
  scheduledSkills,
};
