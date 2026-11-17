import { spawnSync } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { WikiSearch } from '../src/search.mjs';

await mkdir('/tmp/wiki-a', { recursive: true });
await mkdir('/tmp/wiki-b', { recursive: true });
await writeFile('/tmp/wiki-a/网络.md', '# 测试网络\n模拟数据：测试交换机');
await writeFile('/tmp/wiki-b/网络.md', '# 游戏模拟\n模拟数据：测试交换机');
const r = await new WikiSearch().search(process.env.WIKI_HOME, '测试交换机');
assert.deepEqual(r.results.map(x => x.vault), ['wiki-a', 'wiki-b']);
assert.equal(r.total, 2);
console.log('合成 Wiki 搜索、库顺序：通过');

const tests = spawnSync(process.execPath, ['--test', 'test/permissions.test.mjs', 'test/register.test.mjs', 'test/search.test.mjs'], { stdio: 'inherit', timeout: 120000 });
if (tests.status !== 0) throw new Error(`单元测试失败: ${tests.error || tests.status}`);

const pi = spawnSync('pi', ['--mode', 'rpc', '--no-session', '--offline', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files', '-e', '/app/src/index.ts'], {
  input: JSON.stringify({ id: 'tools', type: 'get_commands' }) + '\n' + JSON.stringify({ id: 'state', type: 'get_state' }) + '\n',
  encoding: 'utf8', timeout: 30000,
});
if (pi.error || pi.status !== 0) throw new Error(`Pi RPC 启动失败: ${pi.error || pi.stderr}`);
const records = pi.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
assert(records.some(x => x.id === 'state' && x.success === true), 'Pi get_state 未成功');
console.log('Pi 1.5.2 容器内 RPC 启动：通过');
