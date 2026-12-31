// Standalone Node entry point in a user-visible native console. This file
// also supplies the same parser and target check to the Electron main process.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const windows = process.platform === "win32";
const hidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const shell =
  /^(?:cmd|command|powershell(?:_ise)?|pwsh|wsl|wt|conhost|bash|sh|dash|zsh|fish|ksh|csh|cscript|wscript|mshta|rundll32|regsvr32|start|explorer|env|sudo|runas|xargs|eval|osascript|open|systemd-run|busybox|script|ssh|tmux|screen|x-terminal-emulator)$/i;
function proposal(text, expect) {
  if (
    typeof text !== "string" ||
    text.length > 4096 ||
    hidden.test(text) ||
    /[&|;<>$%*?^\x60']/.test(text) ||
    text.trim() !== text ||
    (expect !== undefined &&
      (typeof expect !== "string" ||
        !expect.trim() ||
        expect.length > 200 ||
        hidden.test(expect)))
  )
    return null;
  const [program, ...words] = text.match(/"[^"]*"|[^ "]+/g) ?? [];
  if (
    !program ||
    !/^[a-z0-9][a-z0-9_+-]*(?:\.[a-z0-9_+-]+)*$/i.test(program) ||
    /\.(?:bat|cmd|ps1|vbs|com|sh)$/i.test(program) ||
    shell.test(program.replace(/\.exe$/i, "")) ||
    words.length > 64 ||
    [program, ...words].join(" ") !== text
  )
    return null;
  const args = words.map((w) => (w.startsWith('"') ? w.slice(1, -1) : w));
  if (
    /^(?:node|nodejs|python[\d.]*|ruby|perl|php|deno|bun)(?:\.exe)?$/i.test(
      program,
    ) &&
    args.some((a) =>
      /^(?:-[ercp]|--eval|--print|--require|--import|eval)(?:=|$)/i.test(a),
    )
  )
    return null;
  // Avoid broad account/token disclosure from ambiguous name requests.
  if (/^whoami(?:\.exe)?$/i.test(program) && args.length) return null;
  return { program, args };
}

function identify(file) {
  if (
    !path.isAbsolute(file) ||
    hidden.test(file) ||
    (windows && !/^[a-z]:\\[^:]+\.exe$/i.test(file)) ||
    shell.test(path.basename(file).replace(/\.exe$/i, ""))
  )
    throw Error();
  const s = fs.statSync(file, { bigint: true });
  if (!s.isFile() || fs.realpathSync.native(file) !== file) throw Error();
  fs.accessSync(file, fs.constants.X_OK);
  return [s.dev, s.ino, s.size, s.ctimeNs].join(":");
}

// One bounded JSON message per line, in strict request/response order.
async function* messages(socket) {
  socket.setEncoding("utf8");
  let pending = "";
  for await (const chunk of socket) {
    pending += chunk;
    if (pending.length > 131072) throw Error();
    let end;
    while ((end = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      yield JSON.parse(line);
    }
  }
}
const send = (socket, value) => socket.write(JSON.stringify(value) + "\n");
const clean = (s) =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" || c === "\t" ? c : "�"));
function verdict(code, output, expect) {
  const status =
    code !== 0
      ? "Exit " + code
      : !expect
        ? "Exit 0"
        : output.includes(expect)
          ? "Exit 0 · ✓ " + expect
          : "Exit 0 · ✗ " + expect;
  return (
    status +
    (output
      ? "\n" + output.slice(0, 4096) + (output.length > 4096 ? "…" : "")
      : "")
  );
}

// Neither the launcher nor the program needs the provider environment.
function programEnvironment(source = process.env) {
  const result = {};
  for (const key of [
    "SystemRoot",
    "USERPROFILE",
    "TEMP",
    "TMP",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramFiles",
    "HOME",
    "LANG",
    "DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "WAYLAND_DISPLAY",
    "PATH",
  ])
    if (source[key]) result[key] = source[key];
  return result;
}

async function perform(plan, socket, write, start = spawn) {
  const parsed = proposal(plan.text, plan.expect);
  if (!parsed || socket.destroyed || identify(plan.file) !== plan.id)
    throw Error();
  const env = programEnvironment();
  const child = start(plan.file, parsed.args, {
    env,
    cwd: plan.cwd,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stop = () => {
    if (child.exitCode == null) child.kill("SIGKILL");
  };
  socket.once("close", stop);
  socket.once("end", stop);
  const timer = setTimeout(stop, 60000);
  const chunks = [];
  let bytes = 0;
  const read = (chunk) => {
    bytes += chunk.length;
    if (bytes <= 65536) chunks.push(chunk);
    else stop();
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  try {
    const [code] = await once(child, "close");
    if (!Number.isInteger(code) || bytes > 65536) throw Error();
    const output = clean(Buffer.concat(chunks).toString("utf8")).trim();
    await write("\n" + output + "\n[exit " + code + "]\n");
    return { code, output };
  } finally {
    clearTimeout(timer);
    socket.off("close", stop);
    socket.off("end", stop);
  }
}

async function serve(socket, write, start) {
  const frames = messages(socket);
  const { value: plan } = await frames.next();
  if (
    !plan ||
    !proposal(plan.text, plan.expect) ||
    typeof plan.cwd !== "string" ||
    hidden.test(plan.cwd) ||
    !path.isAbsolute(plan.cwd) ||
    identify(plan.file) !== plan.id
  )
    throw Error();
  // Inert input buffer. Only a message from the approval owner can release it.
  await write(
    "\nOpensky · Waiting for approval\n" +
      plan.cwd +
      "\n" +
      plan.file +
      "\n> " +
      plan.text +
      "\n",
  );
  send(socket, { ready: true });
  const { value: approval } = await frames.next();
  if (approval?.run !== true) return false;
  const result = await perform(plan, socket, write, start);
  send(socket, result);
  return true;
}

if (require.main === module) {
  const [address, ticket] = process.argv.slice(2);
  if (!process.stdin.isTTY || !process.stdout.isTTY || !address || !ticket)
    process.exit(1);
  const socket = net.connect(address);
  send(socket, { ticket });
  socket.setTimeout(95000, () => socket.destroy());
  const write = (s) =>
    new Promise((resolve, reject) =>
      process.stdout.write(s, (e) => (e ? reject(e) : resolve())),
    );
  serve(socket, write)
    .then((done) => {
      socket.end();
      if (done) {
        process.stdout.write("\nPress Enter to close\n");
        process.stdin.once("data", () => process.exit(0));
      }
    })
    .catch(() => {
      socket.destroy();
      process.exitCode = 1;
    });
}
module.exports = {
  programEnvironment,
  proposal,
  identify,
  serve,
  send,
  messages,
  verdict,
};
