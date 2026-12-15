// End-to-end test of the terminal runner: starts a server, writes a .http with
// two chained requests and assertions, runs the runner and checks the output
// and the exit code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './test-children.mjs';

const RUNNER = process.env.CLI_PATH ?? 'dist-cli/cli/index.js';
if (!fs.existsSync(RUNNER)) {
  console.error(`the runner ${RUNNER} does not exist: build it first (npm run build:cli or npx webpack)`);
  process.exit(2);
}
console.log(`runner: ${RUNNER}`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-test-'));
// Removed however the test ends. A leftover in the temp folder is not worth an
// exit code, so a folder that will not go is left there.
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left behind */ } });
const server = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'test-server.cjs');
const serverProcess = start(process.execPath, [server, '127.0.0.1'], { stdio: ['ignore', 'pipe', 'inherit'] });
const serverPort = await new Promise((res, rej) => {
  serverProcess.stdout.once('data', d => res(JSON.parse(d.toString()).port));
  setTimeout(() => rej(new Error('the server did not start')), 8000);
});

const BR = String.fromCharCode(10);
const write = (name, lines) => {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, lines.join(BR) + BR);
  return f;
};

const good = write('api.http', [
  `@host = http://127.0.0.1:${serverPort}`,
  '',
  '# @name login',
  'POST {{host}}/auth',
  'Content-Type: application/json',
  '',
  '{"user":"ana"}',
  '',
  '# @assert status == 200',
  '# @assert body.$.token exists',
  '',
  '###',
  '',
  '# @name facturas',
  'GET {{host}}/facturas',
  'Authorization: Bearer {{login.response.body.$.token}}',
  '',
  '# @assert status == 200',
  '# @assert body.$.total == 3',
  '# @assert header.content-type contains json',
  '# @assert headers.content-type contains application',
  '# @assert time < 10000',
]);

const bad = write('failing.http', [
  `GET http://127.0.0.1:${serverPort}/not-found`,
  '',
  '# @assert status == 200',
]);

const run = (args) => new Promise((res) => {
  const p = start(process.execPath, [RUNNER, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', error = '';
  p.stdout.on('data', d => output += d);
  p.stderr.on('data', d => error += d);
  p.on('close', exitCode => res({ exitCode, output, error }));
});

let failures = 0;
const ok = (n, c, extra = '') => { console.log(`${c ? '  OK  ' : '  FAIL '} ${n}${extra ? ' · ' + extra : ''}`); if (!c) failures++; };

console.log('== P-23 · the whole file, with two chained requests');
const r1 = await run([good]);
console.log(r1.output.trim().split(BR).map(l => '     ' + l).join(BR));
ok('exits with code 0 when everything passes', r1.exitCode === 0, `code ${r1.exitCode}`);
ok('runs both requests', (r1.output.match(/ok /g) || []).length === 2);
ok('the token of the first reaches the second', r1.output.includes('facturas') && !/^(FAIL|ERROR)/m.test(r1.output));
ok('the summary counts the requests', r1.output.includes('2 requests, all green'), r1.output.trim().split(BR).pop());

console.log(BR + '== P-23 · a failing assertion');
const r2 = await run([bad]);
ok('exits with code 1', r2.exitCode === 1, `code ${r2.exitCode}`);
ok('says which assertion failed and with what value', r2.output.includes('status == 200') && r2.output.includes('404'));
ok('marks the failing request and counts it in the singular', /^FAIL /m.test(r2.output) && r2.output.includes('1 request, 1 failure') && !r2.output.includes('failures'), r2.output.trim().split(BR).pop());

console.log(BR + '== JSON output, for continuous integration');
const r3 = await run([good, '--json']);
let data = null;
try { data = JSON.parse(r3.output); } catch { /* reported below */ }
ok('the output is valid JSON', data !== null);
ok('one step per request, with its assertions', data?.steps?.length === 2 && data.steps[1].assertions.length === 5);
ok('the assertions on headers and time pass', data?.steps?.[1]?.assertions?.every(a => a.passed === true) === true,
  (data?.steps?.[1]?.assertions ?? []).filter(a => !a.passed).map(a => a.assertion?.raw ?? '?').join(' | '));
ok('each assertion says whether it passes', data?.steps?.[0]?.assertions?.every(a => a.passed === true) === true);

console.log(BR + '== variables from the command line');
const withVar = write('var.http', ['GET {{target}}/facturas', 'Authorization: Bearer tok-123', '', '# @assert status == 200']);
const r4 = await run([withVar, '--var', `target=http://127.0.0.1:${serverPort}`]);
ok('--var substitutes the variable', r4.exitCode === 0, r4.output.trim().split(BR)[0]);

console.log(BR + '== JetBrains format: environment files, import, run and secrets');
fs.writeFileSync(path.join(tmp, 'http-client.env.json'), JSON.stringify({ dev: { host: `http://127.0.0.1:${serverPort}`, path: '/echo/public' } }));
fs.writeFileSync(path.join(tmp, 'http-client.private.env.json'), JSON.stringify({ dev: { path: '/echo/private' } }));
fs.mkdirSync(path.join(tmp, 'lib'), { recursive: true });
write(path.join('lib', 'auth.http'), ['# @name login', 'POST {{host}}/auth', 'Content-Type: application/json', '', '{"user":"ana"}']);
const jet = write('jet.http', [
  'import ./lib/auth.http',
  '',
  'run #login',
  '',
  '# @assert status == 200',
  '# @assert body.$.token exists',
  '',
  '###',
  '',
  'GET {{host}}{{path}}',
  'X-Test: {{$secret API_KEY}}-{{$random.integer(5,6)}}',
  '',
  '# @assert body.$.path == /echo/private',
  '# @assert body.$.header == clave-123-5',
  '',
  '###',
  '',
  'GET {{host}}/facturas',
  'Authorization: Bearer {{login.response.body.$.token}}',
  '',
  '# @assert status == 200',
]);
const r7 = await run([jet, '--env', 'dev', '--secret', 'API_KEY=clave-123', '--json']);
let d7 = null; try { d7 = JSON.parse(r7.output); } catch { /* below */ }
ok('--env reads the environment from http-client.env.json and the private one wins', r7.exitCode === 0 && d7?.steps?.[1]?.assertions?.every(a => a.passed), r7.output.slice(0, 300));
ok('run #login runs the imported request by its name', d7?.steps?.[0]?.name === 'login' && d7?.steps?.[0]?.status === 200);
ok('the response of the imported request chains in the importing file', d7?.steps?.[2]?.status === 200);
const r8 = await run([jet, '--env', 'dev']);
ok('without the secret, an error that says which one and how to pass it', r8.exitCode === 1 && r8.output.includes('missing secret "API_KEY"') && r8.output.includes('RESTCLIENT_SECRET_API_KEY'), r8.output.split(BR).find(l => l.includes('secret')) ?? '');
const r9 = await new Promise((res) => {
  const p2 = start(process.execPath, [RUNNER, jet, '--env', 'dev', '--continue'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RESTCLIENT_SECRET_API_KEY: 'clave-123' } });
  let output = ''; p2.stdout.on('data', d => output += d); p2.on('close', exitCode => res({ exitCode, output }));
});
ok('the secret also arrives through RESTCLIENT_SECRET*', r9.exitCode === 0, r9.output.split(BR)[1] ?? '');
const r10 = await run([jet, '--env', 'no-existe', '--secret', 'API_KEY=x', '--continue']);
ok('an environment that does not exist warns, lists the ones there are, and does not blow up', r10.exitCode !== 2 && r10.error.includes('--env no-existe: no such environment') && r10.error.includes('Available: dev'), r10.error.split(BR)[0]);

console.log(BR + '== streaming: SSE and WebSocket');
const sse = write('sse.http', [
  `GET http://127.0.0.1:${serverPort}/sse`,
  '',
  '# @assert status == 200',
  '# @assert header.content-type contains event-stream',
  '# @assert sse.count == 3',
  '# @assert sse.first == {"delta":"Hola"}',
  '# @assert sse.last == [DONE]',
]);
const r12 = await run([sse, '--timeout', '5000']);
ok('a text/event-stream is read whole and sse.* works', r12.exitCode === 0, r12.output.trim().split(BR).slice(0, 3).join(' | '));
const ws = write('socket.http', [
  '# @timeout 700',
  `WEBSOCKET ws://127.0.0.1:${serverPort}/socket`,
  'X-Test: ana',
  '',
  '{"a":1}',
  '===',
  'segundo',
  '',
  '# @assert status == 101',
  '# @assert ws.count == 3',
  '# @assert ws.first == hola ana',
  '# @assert ws.last == eco: segundo',
]);
const r13 = await run([ws, '--json']);
let d13 = null; try { d13 = JSON.parse(r13.output); } catch { /* below */ }
ok('WEBSOCKET: greeting, echo of two messages and close on @timeout', r13.exitCode === 0 && d13?.steps?.[0]?.status === 101, (d13?.steps?.[0]?.assertions ?? []).filter(a => !a.passed).map(a => a.assertion + ' -> ' + a.actual).join(' | ') || r13.error.slice(0, 200));

console.log(BR + '== P-140 · a variable left in a <@ file');
fs.writeFileSync(path.join(tmp, 'p140.json'), '{"who":"{{p140who}}","token":"{{login.response.body.$.token}}","left":"{{p140nobody}}"}');
const p140 = write('p140.http', [
  `@host = http://127.0.0.1:${serverPort}`,
  '@p140who = ana',
  '',
  '# @name login',
  'POST {{host}}/auth',
  '',
  '###',
  '',
  'POST {{host}}/echo/p140',
  'Content-Type: application/json',
  '',
  '<@ ./p140.json',
]);
const r140 = await run([p140, '--json']);
let d140 = null; try { d140 = JSON.parse(r140.output); } catch { /* below */ }
ok('it is not sent: ERROR, exit code 1, and the file and the name in the error', r140.exitCode === 1 && d140?.steps?.[1]?.status === undefined
  && /p140\.json: unresolved variable: p140nobody/.test(d140?.steps?.[1]?.error ?? ''), d140?.steps?.[1]?.error ?? r140.output.slice(0, 200));
ok('a file variable and the response of a request before it resolve in the file, as in the request', typeof d140?.steps?.[1]?.error === 'string' && !d140.steps[1].error.includes('p140who') && !d140.steps[1].error.includes('login.'));
ok('and the error says how to send the file as it is', (d140?.steps?.[1]?.error ?? '').includes('"<" instead of "<@" sends the file as it is'));
fs.writeFileSync(path.join(tmp, 'p140.json'), '{"who":"{{p140who}}","token":"{{login.response.body.$.token}}"}');
const r140b = await run([p140, '--json']);
let d140b = null; try { d140b = JSON.parse(r140b.output); } catch { /* below */ }
ok('with everything defined it is sent, the values in place', r140b.exitCode === 0 && (d140b?.steps?.[1]?.body ?? '').includes('{\\"who\\":\\"ana\\",\\"token\\":\\"tok-123\\"}'), (d140b?.steps?.[1]?.body ?? r140b.output).slice(0, 200));
fs.writeFileSync(path.join(tmp, 'p140-guid.json'), '{"id":"{{p140id}}"}');
const p140guid = write('p140-guid.http', ['@p140id = {{$guid}}', '', `POST http://127.0.0.1:${serverPort}/echo/{{p140id}}`, '', '<@ ./p140-guid.json']);
const r140g = await run([p140guid, '--json']);
let d140g = null; try { d140g = JSON.parse(r140g.output); } catch { /* below */ }
const g140 = JSON.parse(d140g?.steps?.[0]?.body ?? '{}');
ok('@id = {{$guid}} is one id in the address and in the file', r140g.exitCode === 0 && /^\/echo\/[0-9a-f-]{36}$/.test(g140.path ?? '') && g140.received === `{"id":"${(g140.path ?? '').slice(6)}"}`, `${g140.path} ${g140.received}`);
const p140allowed = write('p140-allowed.http', ['# @allow-unresolved', `POST http://127.0.0.1:${serverPort}/echo/p140`, '', '<@ ./p140.json']);
const r140c = await run([p140allowed, '--json']);
let d140c = null; try { d140c = JSON.parse(r140c.output); } catch { /* below */ }
ok('with # @allow-unresolved the text goes as it is', r140c.exitCode === 0 && (d140c?.steps?.[0]?.body ?? '').includes('{{login.response.body.$.token}}'), (d140c?.steps?.[0]?.body ?? r140c.output).slice(0, 200));

console.log(BR + '== multipart with a file, pasted cURL and --junit');
fs.writeFileSync(path.join(tmp, 'adjunto.txt'), 'attachment content {{host}}');
const multi = write('multi.http', [
  `POST http://127.0.0.1:${serverPort}/echo/subida`,
  'Content-Type: multipart/form-data; boundary=----limite',
  '',
  '------limite',
  'Content-Disposition: form-data; name="fichero"; filename="adjunto.txt"',
  'Content-Type: text/plain',
  '',
  '<@ ./adjunto.txt',
  '------limite--',
  '',
  '# @assert status == 200',
  '# @assert body.$.received contains attachment content http://127.0.0.1',
  '',
  '###',
  '',
  `curl -X POST http://127.0.0.1:${serverPort}/echo/curl \\`,
  "  -H 'X-Test: from-curl' \\",
  "  -d 'a=1'",
  '',
  '# @assert status == 200',
  '# @assert body.$.header == from-curl',
  '# @assert body.$.received == a=1',
]);
const junit = path.join(tmp, 'report.xml');
const r14 = await run([multi, '--var', `host=http://127.0.0.1:${serverPort}`, '--json', '--junit', junit]);
let d14 = null; try { d14 = JSON.parse(r14.output); } catch { /* below */ }
const multiBody = d14?.steps?.[0] ? '' : r14.output.slice(0, 200);
ok('a multipart with <@ file arrives with the content and the variables substituted', r14.exitCode === 0 && d14?.steps?.[0]?.assertions?.every(a => a.passed), (d14?.steps?.[0]?.assertions ?? []).filter(a => !a.passed).map(a => a.assertion + ' -> ' + a.actual).join(' | ') || multiBody);
ok('a pasted curl command is sent the way curl would', d14?.steps?.[1]?.assertions?.every(a => a.passed) === true, (d14?.steps?.[1]?.assertions ?? []).filter(a => !a.passed).map(a => a.assertion + ' -> ' + a.actual).join(' | '));
const xml = fs.existsSync(junit) ? fs.readFileSync(junit, 'utf8') : '';
ok('--junit writes a report with one case per request', xml.includes('tests="2" failures="0" errors="0"') && (xml.match(/<testcase /g) || []).length === 2, xml.slice(0, 120));
const r15 = await run([bad, '--junit', junit]);
const badXml = fs.readFileSync(junit, 'utf8');
ok('the report records the failed assertion', r15.exitCode === 1 && badXml.includes('failures="1"') && badXml.includes('<failure message="status == 200 -&gt; 404"/>'), badXml.split(BR).find(l => l.includes('failure')) ?? '');

console.log(BR + '== P-96 · an unresolved variable is an error, not text');
const unresolved = write('unresolved.http', [
  `GET http://127.0.0.1:${serverPort}/echo/{{nope}}`,
  'X-Test: {{alsoMissing}}',
  '# @assert status == 200',
]);
const rUnresolved = await run([unresolved, '--junit', junit]);
ok('exits with code 1 and marks the request ERROR', rUnresolved.exitCode === 1 && /^ERROR/m.test(rUnresolved.output), rUnresolved.output.trim().split(BR)[0]);
ok('names the variables and how to fix it', rUnresolved.output.includes('unresolved variables: nope, alsoMissing') && rUnresolved.output.includes('--var'), rUnresolved.output.split(BR).find(l => l.includes('unresolved')) ?? '');
const unresolvedXml = fs.readFileSync(junit, 'utf8');
ok('the report records it as an error', unresolvedXml.includes('errors="1"') && unresolvedXml.includes('unresolved variables'), unresolvedXml.split(BR).find(l => l.includes('error')) ?? '');
const nested = write('nested.http', [
  `@host = http://127.0.0.1:${serverPort}`,
  '',
  '# @name login',
  'POST {{host}}/auth',
  'Content-Type: application/json',
  '',
  '{"user":"ana"}',
  '',
  '###',
  '',
  '@token = {{login.response.body.$.token}}',
  '@auth = Bearer {{token}}',
  'GET {{host}}/facturas',
  'Authorization: {{auth}}',
  '',
  '# @assert status == 200',
]);
const rNested = await run([nested]);
ok('a file variable that holds another reference resolves, through the response of an earlier request', rNested.exitCode === 0 && !/^ERROR/m.test(rNested.output), rNested.output.trim().split(BR).slice(0, 3).join(' | '));
const sameId = write('same-id.http', [
  '@id = {{$guid}}',
  '@pair = {{id}}-{{id}}',
  `GET http://127.0.0.1:${serverPort}/echo/{{id}}`,
  'X-Test: {{pair}}',
]);
const rSame = await run([sameId, '--json']);
const dSame = rSame.exitCode === 0 ? JSON.parse(JSON.parse(rSame.output).steps[0].body) : undefined;
const guid = dSame ? dSame.path.slice('/echo/'.length) : '';
ok('a file variable holding {{$guid}} is the same value in all its uses, direct or through another variable, as in the editor', rSame.exitCode === 0 && /^[0-9a-f-]{36}$/.test(guid) && dSame.header === `${guid}-${guid}`, rSame.output.slice(0, 160));
const systemOnly = write('system.http', [`GET http://127.0.0.1:${serverPort}/echo/{{$localDatetime iso8601}}`]);
const rSystem = await run([systemOnly]);
ok('a system variable the runner lacks is named as such', rSystem.exitCode === 1 && rSystem.output.includes('$localDatetime iso8601') && rSystem.output.includes('runner does not support'), rSystem.output.split(BR).find(l => l.includes('unresolved')) ?? '');
const allowed = write('allowed.http', [
  '# @allow-unresolved',
  `GET http://127.0.0.1:${serverPort}/echo/{{nope}}`,
  '# @assert status == 200',
]);
const rAllowed = await run([allowed, '--json']);
const dAllowed = rAllowed.exitCode === 0 ? JSON.parse(rAllowed.output) : undefined;
ok('with "# @allow-unresolved" the text goes as it is (braces percent-encoded on the wire)', rAllowed.exitCode === 0 && dAllowed?.steps?.[0]?.status === 200 && /\{\{nope\}\}|%7B%7Bnope%7D%7D/.test(String(dAllowed?.steps?.[0]?.body ?? '')), rAllowed.output.slice(0, 160));

console.log(BR + '== P-97 · without --env, the environment selected in the editor (workspace mode)');
// A project as the editor leaves it in `workspace` mode: its environments and,
// in .rest-client/, the selection marked for the runner. The file is two folders down.
const project = path.join(tmp, 'project');
fs.mkdirSync(path.join(project, 'api', 'v1'), { recursive: true });
fs.mkdirSync(path.join(project, '.rest-client'), { recursive: true });
fs.writeFileSync(path.join(project, 'http-client.env.json'), JSON.stringify({ dev: { p: '/dev' }, prod: { p: '/prod' } }));
const selectionFile = path.join(project, '.rest-client', 'environment.json');
const select = (selection) => fs.writeFileSync(selectionFile, JSON.stringify(selection));
const selHttp = path.join(project, 'api', 'v1', 'sel.http');
fs.writeFileSync(selHttp, [`GET http://127.0.0.1:${serverPort}/echo{{p}}`, ''].join(BR));
const bodyPath = (r) => { try { return JSON.parse(JSON.parse(r.output).steps[0].body).path; } catch { return undefined; } };

select({ name: 'prod', label: 'prod', scope: 'workspace' });
const rPicked = await run([selHttp, '--json']);
ok('the selection is used, and stderr says which one and where from', rPicked.exitCode === 0 && bodyPath(rPicked) === '/echo/prod' && rPicked.error.includes('note: environment "prod"') && rPicked.error.includes(selectionFile), rPicked.error.trim() || rPicked.output.slice(0, 160));
const rExplicit = await run([selHttp, '--env', 'dev', '--json']);
ok('--env still wins, and then nothing is said', rExplicit.exitCode === 0 && bodyPath(rExplicit) === '/echo/dev' && !rExplicit.error.includes('note:'), rExplicit.error.trim() || bodyPath(rExplicit));
// «No environment» in a folder below one that has `prod` selected: it is a
// choice, not an absence, so the search stops there and `prod` is not used.
const nestedSelection = path.join(project, 'api', '.rest-client');
fs.mkdirSync(nestedSelection, { recursive: true });
fs.writeFileSync(path.join(nestedSelection, 'environment.json'), JSON.stringify({ name: 'c0cfe680-4fcd-4b71-a4ba-8cfaee57680a', label: 'No Environment', scope: 'workspace' }));
const rNone = await run([selHttp, '--json']);
ok('«no environment» selected in the editor is no environment, even with "prod" selected further up', rNone.exitCode !== 0 && rNone.output.includes('unresolved variable: p') && !rNone.error.includes('note:'), rNone.output.slice(0, 200));
fs.rmSync(nestedSelection, { recursive: true, force: true });
select({ name: 'Staging (settings)', label: 'Staging (settings)', scope: 'workspace' });
const rSettings = await run([selHttp, '--json']);
ok('an editor environment that only exists in the VS Code settings is named, with why it is not seen', rSettings.error.includes(`the editor's environment "Staging (settings)": no such environment`) && rSettings.error.includes('VS Code settings'), rSettings.error.trim());
select({ name: 'prod', label: 'prod' });
const rLegacy = await run([selHttp, '--json']);
ok('a file without the mark, like the shared one REST Client kept in ~/.rest-client, is not a selection', !rLegacy.error.includes('note:') && rLegacy.output.includes('unresolved variable: p'), rLegacy.error.trim() || rLegacy.output.slice(0, 160));

console.log(BR + '== usage errors');
const r5 = await run([]);
ok('without a file it explains the usage', r5.exitCode === 2 && r5.error.includes('usage:'));
const r6 = await run([good, '--var', 'malescrita']);
ok('a malformed variable is rejected', r6.exitCode === 2 && r6.error.includes('malformed variable: "malescrita"'), r6.error.trim());
const r11 = await run([good, '--secret', 'sin-igual']);
ok('a malformed secret is rejected', r11.exitCode === 2 && r11.error.includes('malformed secret: "sin-igual"'), r11.error.trim());

// An option the runner does not know is an error, not a no-op: ignored, a
// stale `--continuar` in a CI would stop at the first request that cannot be
// sent, with nothing to say why. (What stops the sequence is a send error; a
// failing assertion does not stop it, with or without --continue.)
console.log(BR + '== unknown options and --continue');
const twoSteps = write('two.http', [
  `GET http://127.0.0.1:${serverPort}/echo/x`,
  'X-Test: {{$secret NO_ESTA}}',
  '',
  '###',
  '',
  `GET http://127.0.0.1:${serverPort}/facturas`,
  'Authorization: Bearer tok-123',
  '',
  '# @assert status == 200',
]);
const stepCount = (r) => { try { return JSON.parse(r.output).steps.length; } catch { return -1; } };
const r16 = await run([twoSteps, '--json']);
ok('without --continue it stops at the first request that errors', r16.exitCode === 1 && stepCount(r16) === 1, `${stepCount(r16)} steps`);
const r17 = await run([twoSteps, '--json', '--continue']);
ok('with --continue it goes to the end and still exits with 1', r17.exitCode === 1 && stepCount(r17) === 2, `${stepCount(r17)} steps`);
const r18 = await run([twoSteps, '--json', '--continuar']);
ok('the old name --continuar is rejected and the new one is named', r18.exitCode === 2 && r18.output === '' && r18.error.includes('unknown option --continuar') && r18.error.includes('--continue now'), r18.error.trim());
const r19 = await run([good, '--no-existe']);
ok('an unknown option is rejected without sending anything', r19.exitCode === 2 && r19.output === '' && r19.error.includes('unknown option --no-existe') && r19.error.includes('usage:'), r19.error.trim().split(BR)[0]);
// The MCP server: its root decides which files an agent may name, so an
// argument it does not understand stops it instead of leaving it in the current directory.
const r20 = await run(['mcp', '--raiz', tmp]);
ok('mcp --raiz (old name) does not start and names --root', r20.exitCode === 2 && r20.output === '' && r20.error.includes('--root now'), r20.error.trim());
const r21 = await run(['mcp', '--root']);
ok('mcp --root without a folder does not start', r21.exitCode === 2 && r21.error.includes('--root needs a folder'), r21.error.trim());
const r22 = await run(['mcp', tmp]);
ok('mcp with a stray argument does not start', r22.exitCode === 2 && r22.error.includes('unexpected argument'), r22.error.trim().split(BR)[0]);
const r26 = await run(['mcp', '--root', '']);
ok('mcp --root empty does not start (an undefined variable does not widen the root)', r26.exitCode === 2 && r26.output === '' && r26.error.includes('--root needs a folder'), r26.error.trim());
const r27 = await run(['mcp', '--root', tmp, '--root', tmp]);
ok('mcp with --root twice does not start', r27.exitCode === 2 && r27.output === '' && r27.error.includes('--root given twice'), r27.error.trim());
const twoFailures = write('two-failures.http', [
  `GET http://127.0.0.1:${serverPort}/not-found`,
  '',
  '# @assert status == 200',
  '',
  '###',
  '',
  `GET http://127.0.0.1:${serverPort}/not-found`,
  '',
  '# @assert status == 200',
]);
const r23 = await run([twoFailures]);
ok('a failing assertion does not stop the sequence, and the summary is plural', r23.exitCode === 1 && r23.output.includes('2 requests, 2 failures'), r23.output.trim().split(BR).pop());
const r24 = await run([bad, good]);
ok('two files are rejected instead of running only the last one', r24.exitCode === 2 && r24.output === '' && r24.error.includes('only one file per run, got 2'), r24.error.trim().slice(0, 40));
const r25 = await run([good, '--junit', '--json']);
ok('an option is not the value of another', r25.exitCode === 2 && r25.output === '' && r25.error.includes('--junit needs the path of the XML report, got "--json"'), r25.error.trim());
const r28 = await run(['--json', '--', good]);
ok('after -- what follows is the file', r28.exitCode === 0 && stepCount(r28) === 2, `${stepCount(r28)} steps`);

console.log(BR + '== P-98 · # @set keeps a value of a response for the requests that follow');
const setFolder = path.join(tmp, 'set');
fs.mkdirSync(setFolder, { recursive: true });
const writeSet = (name, lines) => {
  const f = path.join(setFolder, name);
  fs.writeFileSync(f, lines.join(BR) + BR);
  return f;
};
fs.writeFileSync(path.join(setFolder, 'http-client.env.json'), JSON.stringify({ dev: { token: 'stale' } }));
const setHost = `http://127.0.0.1:${serverPort}`;
const setLogin = [
  '# @name login',
  '# @set token = response.body.$.token',
  `POST ${setHost}/auth`,
  'Content-Type: application/json',
  '',
  '{"user":"ana"}',
  '',
  '###',
  '',
];
const setUse = [
  '# @name facturas',
  `GET ${setHost}/facturas`,
  'Authorization: Bearer {{token}}',
  '',
  '# @assert status == 200',
];
const setFile = writeSet('set.http', [...setLogin, ...setUse]);
const rSet = await run([setFile, '--json']);
const dSet = rSet.exitCode === 0 ? JSON.parse(rSet.output) : undefined;
const statuses = (r) => { try { return JSON.parse(r.output).steps.map(x => x.status ?? x.error).join(' '); } catch { return (r.output + r.error).slice(0, 200); } };
ok('the token taken by the login reaches the next request', rSet.exitCode === 0 && dSet?.steps?.[1]?.status === 200, statuses(rSet));
ok('--json names what was taken, never the value', JSON.stringify(dSet?.steps?.[0]?.captures) === JSON.stringify([{ set: 'token = response.body.$.token', name: 'token', taken: true }]) && !JSON.stringify(dSet?.steps?.[0]?.captures).includes('tok-123'), JSON.stringify(dSet?.steps?.[0]?.captures));
const rSetEnv = await run([setFile, '--env', 'dev', '--json']);
ok('a captured value takes the place of the environment\'s', rSetEnv.exitCode === 0 && JSON.parse(rSetEnv.output).steps[1].status === 200, statuses(rSetEnv));
const rSetVar = await run([setFile, '--var', 'token=forced', '--json']);
ok('--var still wins over a captured value', rSetVar.exitCode === 1 && JSON.parse(rSetVar.output).steps[1].status === 401, statuses(rSetVar));
const setFixed = writeSet('fixed.http', ['@token = fixed', '', ...setLogin, ...setUse]);
const rSetFixed = await run([setFixed, '--json']);
ok('a file\'s @variable still wins over a captured value', rSetFixed.exitCode === 1 && JSON.parse(rSetFixed.output).steps[1].status === 401, statuses(rSetFixed));
// The login lives in another file and only ever runs through `run #login`.
writeSet('auth.http', setLogin.slice(0, 6));
const setRun = writeSet('run.http', [
  'import ./auth.http', '',
  'run #login', '', '###', '',
  ...setUse,
]);
const rSetRun = await run([setRun, '--json']);
const dSetRun = rSetRun.exitCode === 0 ? JSON.parse(rSetRun.output) : undefined;
ok('a run #login of an imported file takes what the login\'s # @set lines take', dSetRun?.steps?.length === 2 && dSetRun.steps[1].status === 200, statuses(rSetRun));
// A server that answers with `{{$processEnv …}}` must not make the runner send
// that variable: the payload goes raw with `< file`, the echo returns it.
process.env.RC_P98_SECRET = 'p98-leaked';
fs.writeFileSync(path.join(setFolder, 'payload.txt'), '{{$processEnv RC_P98_SECRET}}');
const setInject = writeSet('inject.http', [
  '# @name echo',
  '# @set v = response.body.$.received',
  `POST ${setHost}/echo/p98-inject`,
  'Content-Type: text/plain',
  '',
  '< ./payload.txt',
  '',
  '###',
  '',
  `GET ${setHost}/echo/p98-captured`,
  'X-Test: {{v}}',
  '',
  '###',
  '',
  `GET ${setHost}/echo/p98-previous`,
  'X-Test: {{echo.response.body.$.received}}',
]);
const rSetInject = await run([setInject, '--continue', '--json']);
const dSetInject = JSON.parse(rSetInject.output || '{"steps":[]}');
ok('a captured value that carries {{$processEnv X}} is not expanded: the request is refused, X never sent', dSetInject.steps[0]?.status === 200 && /unresolved variable: \$processEnv RC_P98_SECRET/.test(dSetInject.steps[1]?.error ?? '') && !rSetInject.output.includes('p98-leaked'), dSetInject.steps.map(x => x.status ?? x.error).join(' | ').slice(0, 300));
ok('nor is a {{name.response…}} value that carries one', /unresolved variable: \$processEnv RC_P98_SECRET/.test(dSetInject.steps[2]?.error ?? ''), String(dSetInject.steps[2]?.error ?? dSetInject.steps[2]?.status).slice(0, 200));
delete process.env.RC_P98_SECRET;
const setMissing = writeSet('missing.http', [
  '# @name login',
  '# @set token = response.body.$.nope',
  `POST ${setHost}/auth`,
  '',
  '###',
  '',
  ...setUse,
]);
const rSetMissing = await run([setMissing, '--junit', junit]);
ok('a # @set that finds nothing fails its request and names the path', rSetMissing.exitCode === 1 && /^FAIL +login/m.test(rSetMissing.output) && rSetMissing.output.includes('@set token = response.body.$.nope   ->  nothing found at body.$.nope'), rSetMissing.output.trim().split(BR).slice(0, 3).join(' | '));
ok('and the next request is not sent with a {{token}} nobody set', /^ERROR +facturas/m.test(rSetMissing.output) && rSetMissing.output.includes('a name a # @set takes'), rSetMissing.output.trim().split(BR).slice(2, 5).join(' | '));
const setXml = fs.readFileSync(junit, 'utf8');
ok('the report records the # @set that took nothing', setXml.includes('<failure message="@set token = response.body.$.nope -&gt; nothing found at body.$.nope"/>'), setXml.split(BR).find(l => l.includes('failure')) ?? '');
const setBody = writeSet('in-body.http', [
  '# @name echo',
  `POST ${setHost}/echo`,
  'Content-Type: text/plain',
  '',
  'hello',
  '# @set path = response.body.$.path',
  '',
  '###',
  '',
  `GET ${setHost}/echo{{path}}`,
]);
const rSetBody = await run([setBody, '--json']);
const dSetBody = rSetBody.exitCode === 0 ? JSON.parse(rSetBody.output) : undefined;
const echoed = (i) => { try { return JSON.parse(dSetBody.steps[i].body); } catch { return {}; } };
ok('a # @set line at the end of the block is not sent as body', echoed(0).received === 'hello' && echoed(1).path === '/echo/echo', `${echoed(0).received} · ${echoed(1).path}`);

console.log(`${BR}===== ${failures} failures`);
process.exit(failures ? 1 : 0);
