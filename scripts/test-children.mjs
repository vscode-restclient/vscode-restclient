// The child processes of an end-to-end test, stopped however the test ends.
//
// A test that threw used to leave its test server running: the scripts only
// stopped it on their last lines. The server keeps the stderr it inherited, so
// whoever ran the test through a pipe went on waiting for that pipe to close.
// The audit did (`execSync`), and waited until CI's own timeout, with no
// message (#102). Windows hid it: there the orphan dies with its parent.
import { spawn } from 'node:child_process';

const children = new Set();

// 'exit' also fires when the script dies of an uncaught error or of a rejected
// top-level await, which is how a failed test ends. SIGKILL, because nothing
// here has anything to save and a child that ignored SIGTERM would stay.
process.on('exit', () => {
  for (const child of children) {
    child.kill('SIGKILL');
  }
});
// A signal ends the process without 'exit'. Exiting on purpose brings it back,
// with the code a shell reports for that signal.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => process.exit(code));
}

/** `spawn`, for a child that must not outlive this process. */
export const start = (command, args, options) => {
  const child = spawn(command, args, options);
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
};
