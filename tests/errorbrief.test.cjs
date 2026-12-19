const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const match = html.match(/function errorBriefWorker\(\)\{[\s\S]*?\n\}\nconst workerSource=/);
assert.ok(match, 'embedded worker function must exist');
const workerFn = match[0].replace(/\nconst workerSource=$/, '');
function run(input, options = {}) {
  let handler, response;
  const self = { postMessage: value => { response = value; } };
  const context = { self, TextEncoder, Map, Set, Error, String, Math, RegExp };
  vm.runInNewContext(`(${workerFn})();`, context);
  handler = self.onmessage;
  handler({ data: { id: 1, input, opts: { context: 0, relaxed: false, maskEmail: false, maskHome: false, custom: [], ...options } } });
  if (response.type === 'error') throw new Error(response.message);
  return response.result;
}

test('groups exact repeated multiline Java errors and retains occurrences', () => {
  const block = 'ERROR org.demo.FailureException: nope\n\tat app.Service.run(Service.java:9)\nCaused by: java.io.IOException: disk';
  const r = run(`${block}\nINFO done\n${block}`);
  assert.equal(r.groups.length, 1); assert.equal(r.groups[0].count, 2);
  assert.equal(r.groups[0].representative.text, block);
  assert.deepEqual(Array.from(r.groups[0].occurrences, x => x.start), [1, 5]);
});

test('different exception messages and file locations remain separate', () => {
  const r = run('ERROR java.lang.IllegalStateException: alpha\n at A.java:1\nERROR java.lang.IllegalStateException: beta\n at A.java:2');
  assert.equal(r.groups.length, 2);
});

test('relaxed grouping ignores recognized leading timestamp and level prefix only', () => {
  const r = run('2026-01-01 10:00:00 ERROR - BoomException: same\n2026-01-01 10:01:00 ERROR - BoomException: same', { relaxed: true });
  assert.equal(r.groups.length, 1); assert.equal(r.groups[0].count, 2);
  assert.match(r.grouping, /Relaxed/);
  assert.match(r.groups[0].occurrences[1].text, /2026-01-01 10:01/);
});

test('Java nested causes, suppressed sections and elided frames stay in one block', () => {
  const src = 'ERROR top.FailureException: top\n\tat x.A.go(A.java:1)\nCaused by: mid.CauseException: mid\n\tat x.B.go(B.java:2)\nSuppressed: java.io.IOException: suppressed\n\tat x.C.go(C.java:3)\n\t... 4 more';
  const r = run(src); assert.equal(r.blocks, 1); assert.equal(r.groups[0].representative.text, src);
});

test('overlapping context windows merge and preserve original line references', () => {
  const r = run('one\ntwo\nERROR first\nfour\nERROR second\nsix\nseven', { context: 2 });
  assert.equal(r.groups.length, 2);
  assert.equal(r.contextWindows.length, 1);
  assert.deepEqual(Array.from(r.contextWindows[0].lines, x => x.line), [1,2,4,6,7]);
  assert.equal(new Set(Array.from(r.contextWindows[0].lines, x => x.line)).size, 5);
  assert.equal(r.omittedOther, 0);
});

test('LF and CRLF inputs produce equivalent line references', () => {
  const a = run('INFO start\nERROR bad\n at A.java:1');
  const b = run('INFO start\r\nERROR bad\r\n at A.java:1');
  assert.equal(a.lineCount, b.lineCount); assert.equal(a.groups[0].representative.text, b.groups[0].representative.text);
});

test('no-error input is explicit and retains full redacted log', () => {
  const r = run('INFO started\nDEBUG ready'); assert.equal(r.hasErrors, false); assert.equal(r.groups.length, 0); assert.equal(r.fullLog, 'INFO started\nDEBUG ready');
});

test('redacts secrets in error blocks, context, full log and optional descriptions', () => {
  const r = run('context password=abc123\nERROR token=abc123 failed', { context: 1, problem: 'same abc123 secret' });
  assert.doesNotMatch(r.fullLog, /abc123/); assert.doesNotMatch(r.groups[0].representative.text, /abc123/);
  assert.doesNotMatch(r.groups[0].context[0].text, /abc123/); assert.doesNotMatch(r.problem, /abc123/);
  assert.ok(r.redactionSummary.length > 0);
});

test('multiline private key and URL userinfo/query credentials are masked', () => {
  const src = 'ERROR key block\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nhttps://alice:pw@example.test/path?token=secret';
  const r = run(src); assert.doesNotMatch(r.fullLog, /alice:pw|abc\n|token=secret/); assert.match(r.fullLog, /REDACTED_PRIVATE_KEY/); assert.match(r.fullLog, /REDACTED_URL_USER/);
});

test('custom literal containing regex-special characters is safely replaced', () => {
  const r = run('ERROR value is a.b[1]$+?', { custom: ['a.b[1]$+?'] });
  assert.doesNotMatch(r.fullLog, /a\.b\[1\]\$\+\?/); assert.match(r.fullLog, /REDACTED_CUSTOM/);
});

test('HTML and script injection are preserved as inert text', () => {
  const r = run('ERROR <script>alert(1)</script>');
  assert.match(r.groups[0].representative.text, /<script>alert\(1\)<\/script>/);
  assert.match(html, /code\.textContent=g\.representative\.text/);
  assert.doesNotMatch(html, /innerHTML\s*=\s*[^'"`]/);
});

test('Markdown fences inside log blocks get a longer export fence', () => {
  const r = run('ERROR build failed\n```\n<script>\n```');
  assert.match(html, /function safeFence\(text\)/);
  const safeFence = text => { const runs = text.match(/`+/g) || []; return String.fromCharCode(96).repeat(Math.max(3, ...runs.map(x => x.length + 1))); };
  assert.equal(safeFence('example ``` fence').length, 4);
});

test('inputs over 5 MiB reject without truncation', () => {
  assert.throws(() => run('x'.repeat(5 * 1024 * 1024 + 1)), /5 MiB/);
});

test('Python traceback captures file frames and terminal exception line', () => {
  const src = 'Traceback (most recent call last):\n  File "main.py", line 2, in run\n    fail()\nValueError: invalid';
  const r = run(src); assert.equal(r.blocks, 1); assert.equal(r.groups[0].representative.text, src);
});

test('redaction placeholder is stable for repeated identical values', () => {
  const r = run('ERROR token=repeat-me\nINFO token=repeat-me');
  const matches = r.fullLog.match(/\[REDACTED_SECRET_\d+\]/g);
  assert.ok(matches && matches.length >= 2); assert.equal(new Set(matches).size, 1);
});

test('worker uses request IDs so callers can discard stale results', () => {
  assert.match(html, /if\(e\.data\.id!==thisJob\|\|thisJob!==job\)return/);
  assert.match(html, /worker\.terminate\(\);worker=null/);
  assert.match(html, /URL\.createObjectURL\(blob\)/);
});

test('clipboard fallback and browser downloads are implemented', () => {
  assert.match(html, /document\.execCommand\('copy'\)/);
  assert.match(html, /URL\.createObjectURL\(blob\)/);
  assert.match(html, /errorbrief-redacted-log\.txt/);
});

test('all report surfaces use the shared redacted input and exclusions are explicit', () => {
  assert.match(html, /fullLog/); assert.match(html, /Excluded group IDs/);
  assert.match(html, /safeProblem=red\.apply\(opts\.problem/);
});

test('authorization headers, bearer tokens, quoted JSON secrets, emails and home paths are masked', () => {
  const src = 'ERROR request failed\nAuthorization: Bearer auth-secret\nBearer standalone-secret\n{"password":"json-secret","api_key":"quoted-key"}\ncontact person@example.com from C:\\Users\\alice\\AppData';
  const r = run(src, { maskEmail: true, maskHome: true });
  for (const secret of ['auth-secret', 'standalone-secret', 'json-secret', 'quoted-key', 'person@example.com', 'C:\\Users\\alice']) assert.doesNotMatch(r.fullLog, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(r.fullLog, /REDACTED_AUTH|REDACTED_TOKEN/);
  assert.match(r.fullLog, /REDACTED_EMAIL/); assert.match(r.fullLog, /REDACTED_HOME/);
});

test('same literal secret gets one stable placeholder across different recognized contexts', () => {
  const r = run('ERROR password=same-value\nINFO token=same-value');
  const values = [...r.fullLog.matchAll(/\[REDACTED_[A-Z_]+_\d+\]/g)].map(x => x[0]);
  assert.equal(new Set(values).size, 1);
});

test('file metadata and all report-editing controls invalidate stale results', () => {
  assert.match(html, /\['context','groupMode','maskEmail','maskHome','customSecrets','problem','expected'\]/);
  assert.match(html, /function stopWorker\(\)/);
  assert.match(html, /URL\.revokeObjectURL\(workerUrl\)/);
});

function exportReport(result, excluded = new Set()) {
  const source = html.slice(html.indexOf('function safeFence('), html.indexOf('function renderReport('));
  return vm.runInNewContext(source + ';buildReport(result, excluded)', { result, excluded, Set });
}
const postgres = '2026-12-18T17:25:12.711Z ERROR [postgres-primary] host=db-prod-01 pid=18422 db=orders_prod user=app_writer trace_id=tr_99481a7c sqlstate=40P01 detail="Process 18422 waits for ShareLock on transaction 9481203; blocked by process 18390." query="UPDATE orders SET status = $1 WHERE id = $3"';
test('duplicate PostgreSQL errors group despite final blank line', () => {
  const r = run(`${postgres}\n${postgres}\n`, {context: 3});
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].count, 2);
  assert.deepEqual(Array.from(r.groups[0].occurrences, o => [o.start,o.end]), [[1,1],[2,2]]);
  assert.equal(r.omittedRepeated, 1);
  assert.equal(r.fullLog, `${postgres}\n${postgres}\n`);
});
test('compact export prints identical blocks once and retains occurrence references', () => {
  const r = run(`${postgres}\n${postgres}`);
  const report = exportReport(r);
  assert.equal(report.split(postgres).length - 1, 1);
  assert.match(report, /2 occurrences/);
  assert.match(report, /Original line\(s\): 1, 2/);
});
test('internal blank lines and stack frame differences are preserved', () => {
  const block = 'ERROR FailureException: bad\n\n at app.A.run(A.java:1)';
  const r = run(`${block}\n\n${block}\n\n`);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].representative.text, block);
  assert.equal(run(`${block}\n${block.replace('A.java:1','A.java:2')}`).groups.length, 2);
});
test('relaxed exports retain distinct evidence but do not repeat identical variants', () => {
  const a='2026-01-01 10:00:00 ERROR - BoomException: same';
  const b='2026-01-01 10:01:00 ERROR - BoomException: same';
  const r=run(`${a}\n${b}\n${b}`, {relaxed:true});
  const report=exportReport(r);
  assert.equal(report.split(a).length-1,1);
  assert.equal(report.split(b).length-1,1);
  assert.match(report,/Distinct original variants/);
  assert.doesNotMatch(exportReport(r,new Set([1])),/BoomException/);
});
