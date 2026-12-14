import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

/** Starts a local test server and runs the suite against it. */
async function main(): Promise<void> {
  delete process.env.ELECTRON_RUN_AS_NODE;
  const root = path.resolve(__dirname, '../../../');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-it-'));
  // The test server shared with the runner's suite (scripts/test-server.cjs):
  // echo, status codes, JSON, XML, HTML, a redirect, SSE and an echo WebSocket.
  const server = path.join(root, 'scripts', 'test-server.cjs');
  const serverProcess = cp.spawn(process.execPath, [server, '::1'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port: string = await new Promise((res, rej) => {
    serverProcess.stdout!.once('data', (d) => res(String(JSON.parse(d.toString()).port)));
    setTimeout(() => rej(new Error('the test server did not start')), 10000);
  });
  console.log(`test server on port ${port}`);

  // This plays someone who ALREADY had REST Client: their settings live in the
  // user's settings.json. VS Code does not let the API write them if no
  // installed extension declares the section, so the only faithful way to test
  // the inheritance is to have them in place beforehand.
  // RC_VSCODE_VERSION=1.81.0 runs the suite on that VS Code instead of the
  // latest stable one: `engines.vscode` in the manifest promises a version, and
  // this is the way to see whether the promise holds. Each version keeps its
  // own user data: an older VS Code does not open what a newer one wrote.
  const version = process.env.RC_VSCODE_VERSION || undefined;
  const userData = path.join(root, '.vscode-test', version ? `user-data-${version}` : 'user-data');
  const userDir = path.join(userData, 'User');
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(
    path.join(userDir, 'settings.json'),
    JSON.stringify({ 'rest-client.defaultHeaders': { 'User-Agent': 'viene-de-restclient' } }, null, 2),
  );

  // Someone coming from REST Client had an environment selected, in the file
  // every window shared: the first window of a workspace inherits it, once.
  const home = path.join(tmp, 'rest-client-home');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'environment.json'), JSON.stringify({ name: 'Inherited env', label: 'Inherited env' }));

  // On Linux the secrets of VS Code go to the keyring of the desktop, and a CI
  // machine has none. A recent VS Code then keeps them in memory by itself; the
  // one of `engines.vscode` fails instead ("Encryption is not available"), and
  // with it every test that stores a `{{$secret}}`. This asks for the store
  // that needs no keyring, on any version.
  const keyring = process.platform === 'linux' ? ['--password-store=basic'] : [];

  try {
    await runTests({
      version,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, './suite/index'),
      launchArgs: [tmp, `--user-data-dir=${userData}`, '--disable-extensions', ...keyring],
      // The extension's own state (selected environment, history, cookies)
      // goes to a folder of the run, never to the real ~/.rest-client.
      extensionTestsEnv: { RC_TEST_PORT: port, RC_TEST_ONLY: process.env.RC_TEST_ONLY ?? '', RC_TEST_USER_DATA: userData, VSC_REST_CLIENT_HOME: home },
    });
  } finally {
    serverProcess.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('The integration tests failed', e);
  process.exit(1);
});
