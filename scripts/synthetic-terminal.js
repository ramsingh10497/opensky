// Exercise the real session protocol without a terminal, keyboard or program.
const net = require("node:net");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { serve } = require("../app/terminal-worker");
function fakeTerminal(run, display = () => {}) {
  return (address, cwd, ticket) => {
    const socket = net.connect(address);
    socket.write(JSON.stringify({ ticket }) + "\n");
    const launcher = new EventEmitter();
    launcher.unref = () => {};
    serve(
      socket,
      (text) => display(text, socket),
      (file, args, options) => {
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = () => {
          child.emit("close", null);
        };
        setImmediate(() => {
          const result = run(file, args, options, child);
          if (!result) return;
          child.stdout.end(result.stdout);
          child.stderr.end(result.stderr);
          child.exitCode = result.code ?? 0;
          child.emit("close", child.exitCode);
        });
        return child;
      },
    ).then(
      () => socket.end(),
      () => socket.destroy(),
    );
    return launcher;
  };
}
module.exports = { fakeTerminal };
