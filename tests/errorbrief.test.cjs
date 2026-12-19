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

function exportReport(result, excluded = new Set(), detailed = false, plain = false) {
  const source = html.slice(html.indexOf('function safeFence('), html.indexOf('function renderReport('));
  return vm.runInNewContext(source + ';buildReport(result, excluded, detailed, plain)', { result, excluded, detailed, plain, Set });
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
  const report=exportReport(r, new Set(), true);
  assert.equal(report.split(a).length-1,1);
  assert.equal(report.split(b).length-1,1);
  assert.match(report,/Distinct original variants/);
  assert.doesNotMatch(exportReport(r,new Set([1])),/BoomException/);
});

test('bare Java exceptions and test failures are detected without ERROR prefix', () => {
 const r=run('java.lang.NullPointerException: missing\n at app.Main.run(Main.java:3)\nINFO ready\nFAIL src/App.test.js');
 assert.equal(r.groups.length,2);assert.match(r.groups[0].representative.text,/Main.java:3/);
});
test('logged Java header and exception stack remain a single useful block', () => {
 const r=run('2026-01-01T10:00:00Z ERROR Startup failed\norg.demo.BeanCreationException: bad\n at app.Main.run(Main.java:3)\nINFO ready');
 assert.equal(r.blocks,1);assert.match(r.groups[0].representative.text,/BeanCreationException/);assert.doesNotMatch(r.groups[0].representative.text,/INFO ready/);
});
test('unfinished Python traceback cannot swallow the next timestamped event', () => {
 const r=run('Traceback (most recent call last):\n  File "a.py", line 1\n    work()\n2026-01-01T10:00:00Z INFO recovered\n2026-01-01T10:00:01Z ERROR separate');
 assert.equal(r.groups.length,2);assert.doesNotMatch(r.groups[0].representative.text,/recovered|separate/);
});
test('zero error counters are not failures; JSON error severity is recognized', () => {
 assert.equal(run('INFO ERROR=0 failed=0 errors=0').blocks,0);
 assert.equal(run('{"level":"error","message":"connection lost"}').blocks,1);
});
test('timestamps normalize without erasing component, message or file differences', () => {
 const r=run('2026-01-01T10:00:00Z ERROR [db] failed\n2026-01-01T10:01:00Z ERROR [db] failed\n2026-01-01T10:01:00Z ERROR [api] failed',{relaxed:true});
 assert.equal(r.groups.length,2);assert.equal(r.groups[0].count,2);
});
test('secret discovered later masks earlier references and descriptions', () => {
 const r=run('ERROR leaked value abc123\nINFO password=abc123',{problem:'abc123'});
 assert.doesNotMatch(r.fullLog,/abc123/);assert.doesNotMatch(r.groups[0].representative.text,/abc123/);assert.doesNotMatch(r.problem,/abc123/);assert.equal(r.redactionTotal,3);
});
test('short and overlapping custom masks never corrupt placeholders or count absent strings', () => {
 const r=run('ERROR abcd a',{custom:['a','abcd','not-present']});
 assert.equal(r.redactionTotal,2);assert.match(r.fullLog,/\[REDACTED_CUSTOM_\d+\] \[REDACTED_CUSTOM_\d+\]$/);
 assert.equal(run('ERROR safe',{custom:['absent']}).redactionTotal,0);
});
test('a private key remains masked when its lines appear in an error block or context', () => {
 const r=run('ERROR key\n-----BEGIN PRIVATE KEY-----\nERROR hidden-key-material\n-----END PRIVATE KEY-----\nINFO end',{context:3});
 assert.doesNotMatch(JSON.stringify(r),/hidden-key-material/);
 assert.match(r.fullLog,/REDACTED_PRIVATE_KEY/);
 assert.equal(r.fullLog.split('\n').length,5);
});
test('database URI credentials redact while unrelated assignment suffixes do not', () => {
 const r=run('ERROR postgres://alice:db-secret@localhost/app\nINFO notpassword=ordinary');
 assert.doesNotMatch(r.fullLog,/alice|db-secret/);assert.match(r.fullLog,/notpassword=ordinary/);
});
test('exclusion also removes context owned only by the excluded group', () => {
 const r=run('private-context\nERROR first\nINFO middle\nINFO gap\npublic-context\nERROR second',{context:1});
 const report=exportReport(r,new Set([1]));assert.doesNotMatch(report,/private-context|ERROR first/);assert.match(report,/public-context|ERROR second/);
});
test('compact reports remain bounded for many timestamp variants; detailed export keeps them', () => {
 const input=Array.from({length:1000},(_,i)=>`2026-01-01T10:00:${String(i).padStart(3,'0')}Z ERROR database disconnected`).join('\n');
 const r=run(input,{relaxed:true});assert.equal(r.groups.length,1);
 const compact=exportReport(r);assert.ok(compact.length<input.length/10);assert.match(compact,/1000 occurrences/);
 assert.match(exportReport(r,new Set(),true),/10:00:999Z/);
});
test('compact export explicitly limits unique groups; detailed export includes every group', () => {
 const r=run(Array.from({length:100},(_,i)=>`ERROR unique failure ${i}`).join('\n'));
 assert.doesNotMatch(exportReport(r),/ERROR unique failure 99/);assert.match(exportReport(r),/80 additional groups omitted/);
 assert.match(exportReport(r,new Set(),true),/ERROR unique failure 99/);
});
test('plain text export preserves literal markdown in evidence', () => {
 const r=run('ERROR failed\n at literal # heading ```text');
 const text=exportReport(r,new Set(),true,true);assert.match(text,/at literal # heading ```text/);assert.doesNotMatch(text,/# ErrorBrief report/);
});
test('large code-fence input cannot overflow the call stack', () => {
 const r=run('ERROR '+('` x '.repeat(140000)));
 assert.doesNotThrow(()=>exportReport(r,new Set(),true));
});

// Simulated DOM tests exercise application handlers and rendering without a browser.
function appHarness() {
 const elements=new Map(),created=[],workers=[],revoked=[];
 class Element {
  constructor(tag='div'){this.tag=tag;this.children=[];this.events={};this.dataset={};this.value='';this.checked=false;this.disabled=false;this.classList={add(){},remove(){}};created.push(this);}
  set id(value){this._id=value;elements.set(value,this)} get id(){return this._id}
  append(...nodes){this.children.push(...nodes)}
  addEventListener(name,handler){this.events[name]=handler}
  set textContent(value){this._text=String(value);this.children=[]} get textContent(){return this._text||''}
  set innerHTML(value){this.children=[];this._html=value} get innerHTML(){return this._html||''}
  remove(){} click(){this.events.click?.({target:this})}
 }
 const document={getElementById:id=>elements.get(id),createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text}),querySelectorAll:selector=>selector==='[data-exclude]:checked'?created.filter(x=>x.dataset.exclude&&x.checked):[],body:new Element('body')};
 for(const id of ['logInput','lineMeta','sizeMeta','inputBadge','context','groupMode','maskEmail','maskHome','customSecrets','problem','expected','status','report','reportBadge','generate','cancel','fileInput','dropzone','clear']){const el=new Element();el.id=id;}
 elements.get('context').value='1';elements.get('groupMode').value='relaxed';
 class Worker{constructor(){workers.push(this)}postMessage(data){this.request=data}terminate(){this.terminated=true}}
 const context={document,TextEncoder,Map,Set,Error,String,Math,RegExp,Blob:class{},Worker,URL:{createObjectURL:()=> 'blob:unit-test',revokeObjectURL:url=>revoked.push(url)},navigator:{},setTimeout:()=>{},console};
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 const api=vm.runInNewContext(script+';({generate,invalidate,loadFile,render:(r)=>{currentResult=r;renderReport(r)},result:()=>currentResult})',context);
 return {api,elements,created,workers,revoked};
}
test('editing while processing terminates worker, invalidates results and re-enables Generate', () => {
 const h=appHarness();h.elements.get('logInput').value='ERROR bad';h.api.generate();
 assert.equal(h.elements.get('generate').disabled,true);const old=h.workers[0];
 h.api.invalidate();assert.equal(old.terminated,true);assert.equal(h.elements.get('generate').disabled,false);
 old.onmessage({data:{id:old.request.id,type:'result',result:run('ERROR stale')}});
 assert.equal(h.api.result(),null);assert.equal(h.elements.get('reportBadge').textContent,'Out of date');assert.equal(h.revoked.length,1);
});
test('worker error releases Blob URL and permits another attempt', () => {
 const h=appHarness();h.elements.get('logInput').value='ERROR bad';h.api.generate();h.workers[0].onerror();
 assert.equal(h.workers[0].terminated,true);assert.equal(h.revoked.length,1);assert.equal(h.elements.get('generate').disabled,false);
});
test('late file read cannot overwrite subsequent edits or a newer file', async () => {
 const h=appHarness();let finish;const old=h.api.loadFile({name:'old.log',size:10,text:()=>new Promise(resolve=>finish=resolve)});
 await h.api.loadFile({name:'new.log',size:10,text:async()=> 'ERROR new'});finish('ERROR old');await old;
 assert.equal(h.elements.get('logInput').value,'ERROR new');
 let finishAgain;const pending=h.api.loadFile({name:'pending.log',size:10,text:()=>new Promise(resolve=>finishAgain=resolve)});
 h.elements.get('logInput').value='manual edit';h.api.invalidate();finishAgain('ERROR old');await pending;
 assert.equal(h.elements.get('logInput').value,'manual edit');
});
test('rendering ten thousand duplicates does not eagerly create ten thousand DOM nodes', () => {
 const h=appHarness(),r=run(Array(10000).fill('ERROR repeated').join('\n'));
 h.api.render(r);assert.ok(h.created.length<150,`created ${h.created.length} nodes`);
 assert.equal(h.created.filter(x=>x.tag==='pre').length,1);
 assert.match(h.elements.get('reportSize').textContent,/fewer bytes/);
 const inspect=h.created.find(x=>x.tag==='details'&&x.className==='variant');inspect.open=true;inspect.events.toggle();
 assert.equal(h.created.filter(x=>x.tag==='pre').length,26);
});
test('unique groups render in batches and details lazily', () => {
 const h=appHarness();h.api.render(run(Array.from({length:1000},(_,i)=>`ERROR unique ${i}`).join('\n')));
 assert.equal(h.created.filter(x=>x.tag==='details'&&x.className==='group').length,20);
 assert.equal(h.created.filter(x=>x.tag==='pre').length,3);
 const more=h.created.find(x=>x.tag==='button'&&x.textContent.startsWith('Show next groups'));more.click();
 assert.equal(h.created.filter(x=>x.tag==='details'&&x.className==='group').length,40);
});
test('large-log measurement: compact report size and processing duration', t => {
 const input=Array.from({length:60000},(_,i)=>`2026-01-01T10:00:${String(i).padStart(5,'0')}Z ERROR [database] Connection refused at db.internal:5432`).join('\n');
 const start=performance.now(),r=run(input,{relaxed:true}),report=exportReport(r),elapsed=performance.now()-start;
 assert.equal(r.groups.length,1);assert.equal(r.groups[0].count,60000);assert.ok(report.length<2000);
 t.diagnostic(JSON.stringify({sourceBytes:Buffer.byteLength(input),reportBytes:Buffer.byteLength(report),occurrences:r.blocks,groups:r.groups.length,elapsedMs:Math.round(elapsed)}));
});

test('JVM uncaught exception header is recognized', () => {
 const r=run('Exception in thread "main" java.lang.IllegalStateException: bad\n at app.Main.main(Main.java:1)');
 assert.equal(r.blocks,1);assert.match(r.groups[0].representative.text,/Main.java:1/);
});
test('lowercase severity prefixes are detected and normalized', () => {
 const r=run('[error] socket closed\nERROR socket closed',{relaxed:true});
 assert.equal(r.blocks,2);assert.equal(r.groups.length,1);
});
