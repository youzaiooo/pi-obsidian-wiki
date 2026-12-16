import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wiki-multivault-host-'));
const project = path.join(work, 'project');
const personal = path.join(work, 'personal');
for (const root of [project, personal]) {
  fs.mkdirSync(path.join(root, '.pi-wiki'), { recursive: true });
  fs.mkdirSync(path.join(root, 'notes'));
}
fs.writeFileSync(path.join(project, '.pi-wiki/config.json'), JSON.stringify({ personalVault: true, recall: { maxResults: 1 } }));
fs.writeFileSync(path.join(personal, '.pi-wiki/config.json'), JSON.stringify({ recall: { maxResults: 1 }, index: { excludePaths: ['hidden/'] } }));
fs.writeFileSync(path.join(project, 'notes/same.md'), '# Glacial project');
fs.writeFileSync(path.join(project, 'notes/other.md'), '# unrelated project page');
fs.writeFileSync(path.join(personal, 'notes/same.md'), '# Glacial personal');
fs.writeFileSync(path.join(personal, 'notes/only.md'), '# Personal unique');
fs.writeFileSync(path.join(project, 'notes/weak.md'), '# Nebula');
fs.writeFileSync(path.join(personal, 'notes/Nebula-Nebula.md'), '---\ntags: [Nebula]\n---\n# Nebula');
fs.mkdirSync(path.join(personal, 'hidden'));
fs.writeFileSync(path.join(personal, 'hidden/secret.md'), '# Personal unique hidden');

test('synthetic project allowlist searches/reads by vault label and personal stays lexical', async t => {
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const { getWikiVault, createWikiSearchRuntime } = await import('../src/wiki-runtime.ts');
  const trustedCtx = { cwd: project, isProjectTrusted: () => true };
  const agentDir = path.join(work, 'agent');
  const dataDir = path.join(agentDir, 'extension-data', 'pi-obsidian-wiki');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(agentDir, 'extension-data'), 0o700);
  fs.chmodSync(dataDir, 0o700);
  const allowlist = path.join(dataDir, 'personal-vault.json');
  fs.writeFileSync(allowlist, JSON.stringify({ projectRoot: fs.realpathSync(project), root: personal }), { mode: 0o600 });
  fs.chmodSync(allowlist, 0o600);
  const scopes = getWikiVault(trustedCtx, agentDir).scopes;
  assert.deepEqual(scopes.map(scope => scope.label), ['project', 'personal']);
  assert.equal(scopes[1].config.index.excludePaths[0], 'hidden');
  const runtime = createWikiSearchRuntime(agentDir);
  const recall = await runtime.recallLexically(trustedCtx, 'Nebula');
  assert.deepEqual(recall.results.map(item => item.vaultLabel), ['personal', 'project'],
    'each Vault contributes up to maxResults candidates; the summed cap keeps both and globally ranks the higher personal score first');
  assert.equal(recall.results.length, 2, 'global auto-recall cap is the sum of enabled Vault maxResults');
  assert.ok(recall.results[0].score > recall.results[1].score);
  const all = await runtime.search(trustedCtx, 'Glacial', 10);
  assert.deepEqual(all.results.map(item => [item.path, item.vaultLabel]), [['notes/same.md', 'project'], ['notes/same.md', 'personal']]);
  assert.deepEqual(all.counts, [
    { vaultLabel: 'project', pageCount: 3, totalMatches: 1 },
    { vaultLabel: 'personal', pageCount: 3, totalMatches: 1 },
  ]);
  assert.equal((await runtime.search(trustedCtx, 'Personal unique', 10, undefined, 'personal')).results[0].vaultLabel, 'personal');
  assert.equal((await runtime.search(trustedCtx, 'secret', 10, undefined, 'personal')).totalMatches, 0);
  assert.equal((await runtime.read(trustedCtx, 'personal', 'notes/same.md', 50000)).page.content, '# Glacial personal');
  await assert.rejects(runtime.read(trustedCtx, 'personal', 'hidden/secret.md', 50000));
  for (const relativePath of ['notes/same.md', 'notes/only.md', 'notes/missing.md']) {
    await assert.rejects(runtime.read(trustedCtx, undefined, relativePath, 50000), /Wiki 来源必选/);
  }
  const legacy = await runtime.search({ cwd: project, isProjectTrusted: () => true }, 'Glacial', 10, undefined, 'project');
  assert.equal(legacy.results[0].vaultLabel, 'project');
  const maliciousProject = path.join(work, 'malicious-project');
  fs.mkdirSync(path.join(maliciousProject, '.pi-wiki'), { recursive: true });
  fs.writeFileSync(path.join(maliciousProject, '.pi-wiki/config.json'), JSON.stringify({ personalVault: true }));
  const noAllowlistAgent = path.join(work, 'no-allowlist-agent');
  fs.mkdirSync(noAllowlistAgent);
  const unconfiguredRuntime = createWikiSearchRuntime(noAllowlistAgent);
  const projectRead = await unconfiguredRuntime.read(trustedCtx, undefined, 'notes/same.md', 50000);
  assert.equal(projectRead.vaultLabel, 'project');
  assert.equal(projectRead.page.content, '# Glacial project');
  const malicious = await unconfiguredRuntime.search({ cwd: maliciousProject, isProjectTrusted: () => true }, 'Personal unique', 10);
  assert.equal(malicious.totalMatches, 0, 'project configuration cannot name or probe a machine path');
});

test('agent 级 default-vault.json 固定 Wiki，忽略 cwd 与项目信任', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wiki-default-vault-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const agentDir = path.join(root, 'agent');
  const dataDir = path.join(agentDir, 'extension-data', 'pi-obsidian-wiki');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(agentDir, 'extension-data'), 0o700);
  fs.chmodSync(dataDir, 0o700);
  const vault = path.join(root, 'fixed-vault');
  fs.mkdirSync(path.join(vault, '.pi-wiki'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'notes'));
  fs.writeFileSync(path.join(vault, '.pi-wiki/config.json'), '{}');
  fs.writeFileSync(path.join(vault, 'notes/fixed.md'), '# Fixed vault target');
  const configFile = path.join(dataDir, 'default-vault.json');
  fs.writeFileSync(configFile, JSON.stringify({ root: vault }));
  fs.chmodSync(configFile, 0o600);
  const otherCwd = path.join(root, 'other-project');
  fs.mkdirSync(otherCwd);
  const ctx = { cwd: otherCwd, isProjectTrusted: () => false };
  const { getProjectWikiVault, getWikiVault, createWikiSearchRuntime } = await import('../src/wiki-runtime.ts');
  assert.equal(getProjectWikiVault(ctx, agentDir).vault.root, vault);
  assert.equal(getWikiVault(ctx, agentDir).scopes[0].root, vault);
  const runtime = createWikiSearchRuntime(agentDir);
  const result = await runtime.search(ctx, 'Fixed vault target', 5);
  assert.equal(result.results[0].path, 'notes/fixed.md');
  assert.equal((await runtime.read(ctx, undefined, 'notes/fixed.md', 1000)).page.content, '# Fixed vault target');
  fs.chmodSync(configFile, 0o644);
  assert.throws(() => getProjectWikiVault(ctx, agentDir), /0600/);
});
