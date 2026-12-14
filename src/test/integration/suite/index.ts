import * as path from 'path';
import * as vscode from 'vscode';
import Mocha from 'mocha';
import { globSync } from 'glob';

export function run(): Promise<void> {
  // RC_VSCODE_VERSION asks for the suite on an older VS Code, and some tests
  // skip there on what that runtime lacks. Without it the suite runs on the
  // latest one, where a skipped test means something stopped being there: that
  // is a failure, not a pass.
  const asked = process.env.RC_VSCODE_VERSION;
  if (asked && vscode.version !== asked) {
    return Promise.reject(new Error(`RC_VSCODE_VERSION=${asked}, but this is VS Code ${vscode.version}.`));
  }
  const mocha = new Mocha({ ui: 'bdd', timeout: 30000, forbidPending: !asked });
  const root = path.resolve(__dirname);
  // RC_TEST_ONLY=send runs only that suite: to isolate a failure without waiting for all of them.
  const only = process.env.RC_TEST_ONLY;
  const files = globSync('**/*.test.js', { cwd: root }).sort().filter((f) => !only || f.includes(only));
  // A filter that matches nothing must not come back green with zero tests run.
  if (files.length === 0) {
    return Promise.reject(new Error(only ? `RC_TEST_ONLY=${only} matches no test file.` : 'No test files found.'));
  }
  for (const f of files) {
    mocha.addFile(path.resolve(root, f));
  }
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} tests failed.`)) : resolve()));
  });
}
