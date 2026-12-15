import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writeVaultPage } from '../src/vault-write.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-write-')));
  const vault = path.join(root, 'vault');
  fs.mkdirSync(path.join(vault, '.pi-wiki'), { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return vault;
}

test('wiki_write 可以新建、覆盖更新并自动备份，也可以追加和按章节插入', t => {
  const vault = fixture(t);
  const page = 'entities/station.md';
  assert.equal(writeVaultPage({ vaultRoot: vault, relativePath: page, content: '# Station\n\nold\n', mode: 'create' }).status, 'created');
  assert.throws(() => writeVaultPage({ vaultRoot: vault, relativePath: page, content: 'x', mode: 'create' }), /已存在/);

  const updated = writeVaultPage({ vaultRoot: vault, relativePath: page, content: '# Station\n\nnew\n' });
  assert.equal(updated.status, 'updated');
  assert.equal(updated.backup, '.pi-wiki/backups/entities/station.md');
  assert.equal(fs.readFileSync(path.join(vault, page), 'utf8'), '# Station\n\nnew\n');
  assert.equal(fs.readFileSync(path.join(vault, updated.backup), 'utf8'), '# Station\n\nold\n');
  assert.equal(writeVaultPage({ vaultRoot: vault, relativePath: page, content: '# Station\n\nnew\n' }).status, 'unchanged');

  writeVaultPage({ vaultRoot: vault, relativePath: page, content: '- new fact', mode: 'append' });
  assert.match(fs.readFileSync(path.join(vault, page), 'utf8'), /new\n\n- new fact/);

  writeVaultPage({ vaultRoot: vault, relativePath: page, content: '- first source', mode: 'section', heading: '来源' });
  let body = fs.readFileSync(path.join(vault, page), 'utf8');
  assert.match(body, /## 来源\n\n- first source/);
  writeVaultPage({ vaultRoot: vault, relativePath: page, content: '- second source', mode: 'section', heading: '## 来源' });
  body = fs.readFileSync(path.join(vault, page), 'utf8');
  assert.match(body, /## 来源\n\n- first source\n\n- second source/);
});

test('wiki_write 拒绝越界路径、排除目录和符号链接', t => {
  const vault = fixture(t);
  assert.throws(() => writeVaultPage({ vaultRoot: vault, relativePath: '../outside.md', content: 'x' }), /相对路径/);
  assert.throws(() => writeVaultPage({ vaultRoot: vault, relativePath: 'raw/a.md', content: 'x' }), /排除/);
  assert.throws(() => writeVaultPage({ vaultRoot: vault, relativePath: 'a.txt', content: 'x' }), /Markdown/);
  fs.mkdirSync(path.join(vault, 'notes'));
  fs.writeFileSync(path.join(vault, 'notes/real.md'), 'real');
  fs.symlinkSync(path.join(vault, 'notes/real.md'), path.join(vault, 'notes/link.md'));
  assert.throws(() => writeVaultPage({ vaultRoot: vault, relativePath: 'notes/link.md', content: 'x' }), /普通文件/);
});
