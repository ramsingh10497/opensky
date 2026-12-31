const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const {
  programEnvironment,
  proposal,
  identify,
  messages,
  send,
  verdict,
} = require("./terminal-worker");
const windows = process.platform === "win32";

function resolveProgram(name, search = process.env.PATH) {
  const base = windows && !/\.exe$/i.test(name) ? name + ".exe" : name;
  const dirs = (search || "").split(path.delimiter);
  if (windows) dirs.unshift(path.join(process.env.SystemRoot, "System32"));
  for (const entry of dirs) {
    const dir = entry.replace(/^"(.*)"$/, "$1");
    if (!path.isAbsolute(dir) || (windows && !/^[a-z]:\\/i.test(dir))) continue;
    try {
      const file = fs.realpathSync.native(path.join(dir, base));
      const id = identify(file);
      return { file, id };
    } catch {
      /* Skip missing programs and unusable search entries. */
    }
  }
  throw Error("Program not found");
}

function launchConsole(address, cwd, ticket) {
  if (!windows && process.platform !== "linux")
    throw Error("Terminal unavailable");
  const script = path
    .join(__dirname, "terminal-worker.js")
    .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
  const env = programEnvironment();
  const runtime = windows
    ? path.join(env.ProgramFiles, "nodejs", "node.exe")
    : "/usr/bin/node";
  const terminal = windows
    ? path.join(env.LOCALAPPDATA, "Microsoft", "WindowsApps", "wt.exe")
    : "/usr/bin/x-terminal-emulator";
  const args = windows
    ? ["-w", "new", "new-tab", "--title", "Opensky", "--startingDirectory", cwd]
    : ["-e"];
  // Windows execution aliases are reparse points. Following one with
  // existsSync can report a missing file even when CreateProcess works.
  if (
    !fs.existsSync(script) ||
    !fs.existsSync(runtime) ||
    !fs.lstatSync(terminal, { throwIfNoEntry: false })
  )
    throw Error("Terminal unavailable");
  // The launcher sees only fixed bootstrap arguments. No command or model
  // output is passed to the OS terminal's command-line parser.
  return spawn(terminal, [...args, runtime, script, address, ticket], {
    cwd,
    env,
    shell: false,
    stdio: "ignore",
    windowsHide: false,
  });
}

async function visibleCommand(
  { text, expect },
  {
    signal,
    review,
    launchConsole: launch = launchConsole,
    resolveProgram: resolve = resolveProgram,
  },
) {
  signal.throwIfAborted();
  const parsed = proposal(text, expect);
  if (!parsed) throw Error("Unsupported action");
  const { file, id } = resolve(parsed.program);
  const cwd = os.homedir();
  const plan = { text, expect, cwd, file, id };
  const controller = new AbortController();
  const lifetime = AbortSignal.any([signal, controller.signal]);
  const cancel = () => controller.abort();
  const root = windows
    ? null
    : fs.mkdtempSync(path.join(os.tmpdir(), "opensky-terminal-"));
  const address = windows
    ? "\\\\.\\pipe\\opensky-" + randomUUID()
    : path.join(root, "session");
  let peer;
  const server = net.createServer((socket) => {
    if (peer || lifetime.aborted) return socket.destroy();
    peer = socket;
    server.close();
    socket.on("error", cancel);
    socket.once("close", cancel);
    socket.once("end", cancel);
  });
  const close = () => {
    server.close();
    peer?.destroy();
  };
  lifetime.addEventListener("abort", close, { once: true });
  let timer = setTimeout(cancel, 15000);
  try {
    server.listen(address);
    await once(server, "listening", { signal: lifetime });
    lifetime.throwIfAborted();
    // Pipe names can be enumerated on Windows. A connection alone must
    // never disclose a proposed command or its arguments.
    const ticket = randomUUID();
    const child = launch(address, cwd, ticket);
    child.once("error", cancel);
    child.once("exit", (code) => {
      if (code !== 0 && !peer) cancel();
    });
    child.unref();
    await once(server, "connection", { signal: lifetime });
    lifetime.throwIfAborted();
    const replies = messages(peer);
    if ((await replies.next()).value?.ticket !== ticket)
      throw Error("Terminal unavailable");
    lifetime.throwIfAborted();
    send(peer, plan);
    if ((await replies.next()).value?.ready !== true)
      throw Error("Terminal unavailable");
    clearTimeout(timer);
    timer = setTimeout(cancel, 30000);
    lifetime.throwIfAborted();
    const accepted = await review({
      signal: lifetime,
      kind: "run",
      strict: true,
      step: {
        action: "type",
        text: [text, file, cwd, expect && "✓ " + expect]
          .filter(Boolean)
          .join("\n"),
      },
    });
    if (accepted !== true) return null;
    lifetime.throwIfAborted();
    if (peer.destroyed || peer.readableEnded || identify(file) !== id)
      throw Error("Target changed");
    clearTimeout(timer);
    timer = setTimeout(cancel, 65000);
    send(peer, { run: true });
    const { value: result } = await replies.next();
    signal.throwIfAborted();
    if (
      !Number.isInteger(result?.code) ||
      typeof result.output !== "string" ||
      result.output.length > 65536 ||
      /[\p{Cc}\p{Cf}]/u.test(result.output.replace(/[\n\t]/g, ""))
    )
      throw Error("Missing result");
    return verdict(result.code, result.output, expect);
  } finally {
    clearTimeout(timer);
    lifetime.removeEventListener("abort", close);
    close();
    if (root) fs.rmdirSync(root);
  }
}
module.exports = { visibleCommand, resolveProgram, launchConsole };
