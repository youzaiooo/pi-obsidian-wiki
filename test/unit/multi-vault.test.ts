import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveVaults } from '../../src/multi-vault.mjs';
import { DEFAULT_CONFIG } from '../../src/config/defaults.ts';
import { chmodSync } from 'node:fs';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-multivault-'));
test('explicit personal source requires canonical isolated real directory and its own config', () => {
  const project = path.join(work, 'project');
  const personal = path.join(work, 'personal');
  for (const root of [project, personal]) {
    fs.mkdirSync(path.join(root, '.pi-wiki'), { recursive: true });
    fs.writeFileSync(path.join(root, '.pi-wiki/config.json'), JSON.stringify({ index: { excludePaths: ['private/'] } }));
  }
  const agent = path.join(work, 'agent');
  const data = path.join(agent, 'extension-data', 'pi-obsidian-wiki');
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(agent, 'extension-data'), 0o700);
  fs.chmodSync(data, 0o700);
  const allowlist = path.join(data, 'personal-vault.json');
  fs.writeFileSync(allowlist, JSON.stringify({ projectRoot: project, root: personal }), { mode: 0o600 });
  fs.chmodSync(allowlist, 0o600);
  const config = { ...DEFAULT_CONFIG, personalVault: true };
  assert.deepEqual(resolveVaults(project, config, agent).scopes.map(scope => scope.label), ['project', 'personal']);
  for (const invalid of [path.join(project, 'child'), work, path.join(work, 'missing')]) {
    fs.writeFileSync(allowlist, JSON.stringify({ projectRoot: project, root: invalid }), { mode: 0o600 });
    fs.chmodSync(allowlist, 0o600);
    assert.equal(resolveVaults(project, config, agent).personalAvailable, false);
  }
  const link = path.join(work, 'alias');
  fs.symlinkSync(personal, link);
  fs.writeFileSync(allowlist, JSON.stringify({ projectRoot: project, root: link }));
  assert.equal(resolveVaults(project, config, agent).personalAvailable, false);
  assert.equal(resolveVaults(project, config, path.join(work, 'other-agent')).personalAvailable, false);
  fs.writeFileSync(allowlist, '{malformed');
  assert.equal(resolveVaults(project, config, agent).personalAvailable, false);
  fs.rmSync(work, { recursive: true, force: true });
});
