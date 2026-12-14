import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const hostDir = process.argv[2];
assert.ok(hostDir && path.isAbsolute(hostDir), '传入 Pi 1.6.0 package 绝对路径');
const manifest = JSON.parse(fs.readFileSync(path.join(hostDir, 'package.json'), 'utf8'));
assert.equal(manifest.name, '@earendil-works/pi-coding-agent');
assert.match(manifest.version, /^1\.\d+\.\d+$/u);
const cli = path.join(hostDir, 'dist/bundle/cli.js');
assert.ok(fs.existsSync(cli), 'Pi 1.6.0 CLI bundle exists');
const hostAi = path.join(path.dirname(hostDir), 'pi-ai', 'dist/index.js');
assert.ok(fs.existsSync(hostAi), 'Pi 1.6.0 pi-ai runtime exists');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-tui-confirm-')));
fs.chmodSync(root, 0o700);
const tempPath = (...parts) => path.join(root, ...parts);
const children = new Set();
const script = '/usr/bin/script';
const networkBlocked = 'NETWORK_BLOCKED_ATTEMPT';

function readProc(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return '';
    throw error;
  }
}

function signalGroup(pid, signal) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) return;
  try { process.kill(-pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}

function stopChild(child, force = false) {
  const { pid } = child;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  if (child.spawnfile === script) {
    // util-linux script starts the PTY command in a separate session. Check that
    // each candidate still belongs to this script before signaling its group.
    try {
      const childPids = readProc(`/proc/${pid}/task/${pid}/children`).match(/\d+/g) ?? [];
      for (const childPid of childPids.map(Number)) {
        const stat = readProc(`/proc/${childPid}/stat`);
        if (!stat) continue;
        const [, parent, group, session] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        if (Number(parent) === pid && Number(group) === childPid && Number(session) === childPid) {
          signalGroup(childPid, 'SIGKILL');
        }
      }
    } finally {
      // Let script reap the PTY command, including one that starts during cleanup.
      signalGroup(pid, force ? 'SIGKILL' : 'SIGTERM');
    }
  } else {
    signalGroup(pid, 'SIGKILL');
  }
}

let cleanup = false;
function clean() {
  if (cleanup) return;
  cleanup = true;
  try {
    for (const child of children) stopChild(child);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
process.once('exit', clean);

function runChild(command, args, options, { observe, timeoutError, allowNetworkMarker = false }) {
  return new Promise((resolve, reject) => {
    // A detached child leads its own process group, separate from the test runner.
    const child = spawn(command, args, { ...options, detached: true });
    children.add(child);
    let failure;
    let forceTimer;
    const stop = force => {
      try { stopChild(child, force); }
      catch (error) { failure = new AggregateError([failure, error], `${failure.message} (child cleanup failed)`); }
    };
    const fail = error => {
      if (failure) return;
      failure = error;
      clearTimeout(timer);
      stop(false);
      forceTimer = setTimeout(() => {
        stop(true);
        // A surviving inherited pipe must not delay close once we've escalated.
        child.stdin?.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
      }, 3500);
    };
    const timer = setTimeout(() => fail(timeoutError()), 20000);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(forceTimer);
      children.delete(child);
      if (failure) reject(failure);
      else resolve({ code, signal });
    });
    child.on('error', fail);
    child.stdin?.on('error', fail);
    for (const stream of [child.stdout, child.stderr]) {
      let tail = '';
      stream.setEncoding('utf8');
      stream.on('error', fail);
      stream.on('data', text => {
        if (failure) return;
        try {
          const current = tail + text;
          if (!allowNetworkMarker && current.includes(networkBlocked)) {
            fail(new Error(`${path.basename(command)} attempted network access (${networkBlocked})`));
            return;
          }
          tail = current.slice(1 - networkBlocked.length);
          observe(text, child);
        } catch (error) { fail(error); }
      });
    }
  });
}

function makeFixture(name, ingest = false) {
  const base = tempPath(name);
  const agent = path.join(base, 'agent');
  const vault = path.join(base, 'vault');
  const project = path.join(vault, 'project');
  fs.mkdirSync(path.join(vault, '.pi-wiki'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(vault, '.pi-wiki/config.json'), '{}');
  fs.mkdirSync(path.join(agent, 'extension-data/pi-obsidian-wiki'), { recursive: true, mode: 0o700 });
  for (const dir of [agent, path.join(agent, 'extension-data'), path.join(agent, 'extension-data/pi-obsidian-wiki')]) fs.chmodSync(dir, 0o700);
  const grant = ingest ? 'ingest-write-grant.json' : 'write-grant.json';
  fs.writeFileSync(path.join(agent, 'extension-data/pi-obsidian-wiki', grant),
    JSON.stringify({ projectRoot: fs.realpathSync(project), vaultRoot: fs.realpathSync(vault) }), { mode: 0o600 });
  const extension = path.join(base, 'fixture-extension.mjs');
  const nextTool = ingest === 'background' ? `
    const results = context.messages.filter(message => message.role === 'toolResult');
    const evidence = 'Synthetic TUI evidence at dawn';
    if (context.messages.some(message => message.role === 'user' && typeof message.content === 'string' && message.content.startsWith('{"sourceId":'))) {
      return ['commit_synthesis', { summary: evidence, entities: [], concepts: [], key_takeaways: [evidence] }];
    }
    if (results.length === 0) return ['wiki_capture', { source: { kind: 'text', text: evidence } }];
    if (results.length === 1) return ['wiki_ingest', { sourceId: results[0].content.map(block => block.text).join('').match(/[a-f0-9]{64}/)?.[0] }];
  ` : ingest === 'batch' ? `
    const results = context.messages.filter(message => message.role === 'toolResult');
    const evidence = 'Synthetic TUI evidence at dawn';
    if (results.length === 0) return ['wiki_capture', { source: { kind: 'text', text: evidence } }];
    const sourceId = results[0]?.content?.map(block => block.text).join('').match(/[a-f0-9]{64}/)?.[0];
    if (results.length === 1) return ['wiki_synthesize', { sourceId, offset: 0, end: Buffer.byteLength(evidence),
      synthesis: { summary: evidence, key_takeaways: [evidence], entities: [], concepts: [], quotes: [{ text: evidence }] } }];
    if (results.length === 2) return ['wiki_review_ingest', { sourceId }];
    if (results.length === 3) return ['wiki_commit_ingest', { sourceId }];
  ` : ingest ? `
    const results = context.messages.filter(message => message.role === 'toolResult');
    const last = results.at(-1)?.content?.map(block => block.text).join('') ?? '';
    const evidence = 'Synthetic TUI evidence at dawn';
    if (results.length === 0) return ['wiki_capture', { source: { kind: 'text', text: evidence } }];
    if (results.length === 1) {
      const sourceId = last.match(/[a-f0-9]{64}/)?.[0];
      if (!sourceId) throw new Error('synthetic source ID missing');
      return ['wiki_propose', { draft: { path: 'project/ingested.md', title: 'TUI observation', pageKind: 'summary',
        claims: [{ sourceId, statement: evidence, quote: evidence, uncertain: true }] } }];
    }
    if (results.length === 2) {
      const proposalId = last.match(/提案 ([a-f0-9]{64})/)?.[1];
      if (!proposalId) throw new Error('synthetic proposal ID missing');
      return ['wiki_apply_proposal', { proposalId }];
    }
  ` : `
    if (call++ === 0) return ['wiki_ensure_page', { path: 'project/confirmed.md', content: 'synthetic confirmed body' }];
  `;
  const extensionPath = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  fs.writeFileSync(extension, `
import wiki from ${JSON.stringify(pathToFileURL(extensionPath).href)};
import * as ai from ${JSON.stringify(pathToFileURL(hostAi).href)};
export default pi => {
  wiki(pi);
  let call = 0;
  const selectTool = context => { ${nextTool} };
  pi.registerProvider('synthetic', {
    baseUrl: 'http://127.0.0.1:9', apiKey: 'synthetic-only', api: 'openai-completions',
    models: [{ id: 'wiki-fixture', name: 'Wiki fixture', reasoning: false, input: ['text'], contextWindow: 4096,
      maxTokens: 128, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    streamSimple(model, context) {
      const stream = ai.createAssistantMessageEventStream();
      const tool = selectTool(context);
      const last = context.messages.filter(message => message.role === 'toolResult').at(-1) ?? null;
      const content = tool
        ? [{ type: 'toolCall', id: 'synthetic-' + tool[0], name: tool[0], arguments: tool[1] }]
        : [{ type: 'text', text: 'Synthetic fixture complete: ' + JSON.stringify(last) }];
      const stopReason = content[0].type === 'toolCall' ? 'toolUse' : 'stop';
      const message = { role: 'assistant', api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
        stopReason, content, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      stream.push({ type: 'start', partial: structuredClone(message) });
      stream.push({ type: 'done', reason: stopReason, message });
      stream.end();
      return stream;
    },
  });
};
`);
  return { base, agent, vault, project, extension };
}

function networkPreload(file) {
  fs.writeFileSync(file, `
import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import tls from 'node:tls'; import dgram from 'node:dgram';
import { createRequire, syncBuiltinESMExports } from 'node:module';
const require = createRequire(import.meta.url);
const deny = () => { process.stderr.write('${networkBlocked}\\n'); throw new Error('network disabled by TUI test'); };
globalThis.fetch = deny; globalThis.WebSocket = class { constructor() { deny(); } };
http.request = http.get = https.request = https.get = net.connect = net.createConnection = tls.connect = dgram.createSocket = deny;
for (const spec of ['node:http','node:https','node:net','node:tls','node:dgram']) { try { const mod = require(spec); for (const k of ['request','get','connect','createConnection','createSocket']) if (k in mod) mod[k] = deny; } catch {} }
syncBuiltinESMExports();
`);
}

function preloadEnv(fixture, preload) {
  return {
    ...process.env,
    HOME: fixture.base,
    NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
    NODE_COMPILE_CACHE: path.join(fixture.base, 'node-compile-cache'),
  };
}

async function verifyNetworkPreload(env) {
  const source = `import net from 'node:net'; import dgram from 'node:dgram'; for (const attempt of [() => fetch('http://127.0.0.1:9/'), () => net.connect(9, '127.0.0.1'), () => dgram.createSocket('udp4')]) { try { attempt(); process.exitCode = 1; } catch {} }`;
  let output = '';
  const result = await runChild(process.execPath, ['--input-type=module', '-e', source], { env, stdio: ['ignore', 'pipe', 'pipe'] }, {
    allowNetworkMarker: true,
    observe: text => { output += text; },
    timeoutError: () => new Error(`network-deny preload self-test timed out: ${output}`),
  });
  assert.equal(result.code, 0, `network-deny preload self-test failed: ${output}`);
  assert.equal(output.split(networkBlocked).length - 1, 3, 'fetch, TCP, and UDP sockets are intercepted');
}

const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;

async function runTui(fixture, decision, ingest = false) {
  const preload = path.join(fixture.base, 'deny-network.mjs');
  networkPreload(preload);
  const scriptArgs = ['-q', '-e', '-c', `stty cols 100 rows 32; exec ${shellQuote(process.execPath)} ${shellQuote(cli)} --offline --no-session --no-extensions --extension ${shellQuote(fixture.extension)} --no-mcp --no-skills --no-prompt-templates --no-themes --no-context-files --approve --provider synthetic --model wiki-fixture --thinking off --tui-mode regular 'Create the requested synthetic wiki page.'`, '/dev/null'];
  const env = {
    ...preloadEnv(fixture, preload),
    SHELL: '/bin/sh',
    PI_CODING_AGENT_DIR: fixture.agent,
    PI_CODING_AGENT_SESSION_DIR: path.join(fixture.base, 'sessions'),
    PI_OFFLINE: '1',
    PI_TELEMETRY: '0',
    PI_MODEL: '',
    PI_PACKAGE_DIR: path.join(fixture.base, 'empty-packages'),
    TERM: 'xterm-256color',
    CI: '1',
    NO_COLOR: '1',
  };
  fs.mkdirSync(env.PI_CODING_AGENT_SESSION_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(env.PI_PACKAGE_DIR, { recursive: true, mode: 0o700 });
  await verifyNetworkPreload(env);
  let output = '';
  let sent = false;
  let exitSent = false;
  const { code, signal } = await runChild(script, scriptArgs, { cwd: fixture.project, env, stdio: ['pipe', 'pipe', 'pipe'] }, {
    timeoutError: () => new Error(`Pi TUI timed out; prompt=${sent}; output:\n${output.slice(-8000)}`),
    observe(text, child) {
      output += text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
      const code = ingest === 'background' ? output.match(/输入\s+(send 1)\s+确认/)?.[1]
        : ingest === 'batch' ? output.match(/输入 (apply [a-f0-9]{12})。/)?.[1]
        : ingest ? output.match(/确认新建 Wiki 页面。审阅完整提案后输入 (apply [a-f0-9]{16})/)?.[1] : undefined;
      if (!sent && (ingest ? code : output.includes('创建 Wiki 页面？'))) {
        sent = true;
        if (decision === 'accept-conflict') fs.writeFileSync(path.join(fixture.vault, 'project/confirmed.md'), 'pre-existing sentinel');
        // Pi's extension confirm selector defaults to Yes. Down selects No.
        child.stdin.write(ingest ? (decision === 'reject' ? '\r' : code + '\r') : decision === 'reject' ? '\x1b[B\r' : '\r');
      }
      const completed = ingest === 'background' ? decision === 'accept' ? '草稿已就绪' : '模型外发已取消'
        : ingest === 'batch' ? `整理提交 ${decision === 'accept' ? 'created' : 'cancelled'}`
        : ingest ? (decision === 'accept' ? '已创建 Markdown 页面' : '应用已取消')
        : decision === 'accept' ? '已创建：project/confirmed.md' : decision === 'accept-conflict'
          ? '目标已存在，未覆盖：project/confirmed.md' : '用户取消；未发布目标。';
      if (!exitSent && output.includes(completed)) {
        exitSent = true;
        child.stdin.end();
      }
    },
  });
  assert.ok(sent, `Pi TUI confirmation prompt not displayed; code=${code}, signal=${signal}; output:\n${output.slice(-8000)}`);
  return { code, signal, output };
}

try {
  for (const [name, decision, expected] of [['accept', 'accept', true], ['reject', 'reject', false], ['accept-conflict', 'accept-conflict', true]]) {
    const fixture = makeFixture(name);
    const result = await runTui(fixture, decision);
    assert.equal(result.signal, null, `${name}: process exits normally`);
    assert.equal(result.code, 0, `${name}: CLI exit code; ${result.output.slice(-2000)}`);
    assert.match(result.output, /创建 Wiki 页面？/, `${name}: real Pi TUI displayed extension confirmation`);
    assert.equal(result.output.includes(networkBlocked), false, `${name}: network was never attempted`);
    const target = path.join(fixture.vault, 'project/confirmed.md');
    assert.equal(fs.existsSync(target), expected, `${name}: ${expected ? 'accepted page is published' : 'rejected page is not published'}`);
    if (decision === 'accept') assert.equal(fs.readFileSync(target, 'utf8'), 'synthetic confirmed body');
    if (decision === 'accept-conflict') assert.equal(fs.readFileSync(target, 'utf8'), 'pre-existing sentinel', 'a page appearing before confirmation is never overwritten');
  }
  for (const decision of ['accept', 'reject']) {
    const fixture = makeFixture('ingest-' + decision, true);
    const result = await runTui(fixture, decision, true);
    assert.equal(result.signal, null);
    assert.equal(result.code, 0, result.output.slice(-2000));
    const file = path.join(fixture.vault, 'project/ingested.md');
    assert.equal(fs.existsSync(file), decision === 'accept');
    if (decision === 'accept') assert.match(fs.readFileSync(file, 'utf8'), /Synthetic TUI evidence at dawn/);
  }
  for (const decision of ['accept', 'reject']) {
    const fixture = makeFixture('batch-' + decision, 'batch');
    const result = await runTui(fixture, decision, 'batch');
    assert.equal(result.signal, null);
    assert.equal(result.code, 0, result.output.slice(-2000));
    const dir = path.join(fixture.vault, 'sources');
    assert.equal(fs.existsSync(dir), decision === 'accept');
    if (decision === 'accept') assert.match(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8'), /status: ingested/);
  }
  for (const decision of ['accept', 'reject']) {
    const fixture = makeFixture('background-' + decision, 'background');
    const result = await runTui(fixture, decision, 'background');
    assert.equal(result.signal, null);
    assert.equal(result.code, 0, result.output.slice(-2000));
    const ingest = path.join(fixture.agent, 'extension-data/pi-obsidian-wiki/ingest');
    const files = fs.readdirSync(path.join(ingest, fs.readdirSync(ingest)[0]));
    assert.equal(files.some(file => file.startsWith('synthesis-')), decision === 'accept');
    assert.equal(fs.existsSync(path.join(fixture.vault, 'sources')), false);
  }
  // The actual CLI print mode runs with the same explicit synthetic resources, and must refuse without UI.
  const fixture = makeFixture('headless');
  const preload = path.join(fixture.base, 'deny-network.mjs');
  networkPreload(preload);
  const env = { ...preloadEnv(fixture, preload), PI_CODING_AGENT_DIR: fixture.agent, PI_OFFLINE: '1', PI_TELEMETRY: '0',
    PI_CODING_AGENT_SESSION_DIR: path.join(fixture.base, 'sessions') };
  await verifyNetworkPreload(env);
  let text = '';
  const result = await runChild(process.execPath, [cli, '--offline', '--print', '--no-session', '--no-extensions', '--extension', fixture.extension,
    '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--approve', '--provider', 'synthetic',
    '--model', 'wiki-fixture', '--thinking', 'off', 'Create the requested synthetic wiki page.'], {
    cwd: fixture.project, env, stdio: ['ignore', 'pipe', 'pipe'],
  }, {
    observe: chunk => { text += chunk; },
    timeoutError: () => new Error(`headless Pi timed out; output:\n${text.slice(-3000)}`),
  });
  assert.equal(result.signal, null);
  assert.equal(result.code, 0, text.slice(-3000));
  assert.equal(text.includes(networkBlocked), false, 'headless CLI never attempted network access');
  assert.match(text, /confirmation-required|缺少 UI 确认能力/, text.slice(-3000));
  assert.equal(fs.existsSync(path.join(fixture.vault, 'project/confirmed.md')), false, 'headless CLI publishes nothing');
  console.log(`Pi ${manifest.version} TUI: page creation, legacy proposal, background consent, batch publication, refusal and headless checks passed.`);
} finally {
  clean();
}
