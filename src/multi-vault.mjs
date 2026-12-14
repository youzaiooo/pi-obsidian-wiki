import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config/config-loader.ts';

function hasSymlinkBoundary(root) {
  const parsed = path.parse(root);
  let current = parsed.root;
  for (const part of root.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return true;
  }
  return false;
}

function readAllowlistedRoot(agentDir, projectRoot) {
  try {
    if (!path.isAbsolute(agentDir) || hasSymlinkBoundary(path.resolve(agentDir))) return undefined;
    const agent = fs.realpathSync(agentDir);
    if (agent !== path.resolve(agentDir)) return undefined;
    const extensionData = path.join(agent, 'extension-data');
    const wikiData = path.join(extensionData, 'pi-obsidian-wiki');
    const file = path.join(wikiData, 'personal-vault.json');
    for (const directory of [extensionData, wikiData]) {
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) return undefined;
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600 || stat.size > 4096 || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) return undefined;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || data.projectRoot !== projectRoot || typeof data.root !== 'string' || !path.isAbsolute(data.root) || path.normalize(data.root) !== data.root || hasSymlinkBoundary(data.root)) return undefined;
    return fs.realpathSync(data.root);
  } catch {
    return undefined;
  }
}

export function resolveVaults(projectRoot, projectConfig, agentDir) {
  const project = fs.realpathSync(projectRoot);
  const scopes = [{ label: 'project', root: project, config: projectConfig }];
  if (!projectConfig.personalVault) return { scopes, personalAvailable: false };
  const personal = readAllowlistedRoot(agentDir, project);
  if (!personal) return { scopes, personalAvailable: false };
  try {
    const within = (parent, child) => {
      const rel = path.relative(parent, child);
      return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
    };
    if (!fs.statSync(personal).isDirectory() || personal === project || within(project, personal) || within(personal, project)) {
      return { scopes, personalAvailable: false };
    }
    const info = { root: personal, dotWiki: path.join(personal, '.pi-wiki'), configPath: path.join(personal, '.pi-wiki/config.json') };
    if (hasSymlinkBoundary(personal) || hasSymlinkBoundary(info.dotWiki)) return { scopes, personalAvailable: false };
    const configStat = fs.lstatSync(info.configPath);
    if (!configStat.isFile() || configStat.isSymbolicLink() || configStat.nlink !== 1) return { scopes, personalAvailable: false };
    const config = loadConfig(info, true);
    return { scopes: [...scopes, { label: 'personal', root: personal, config }], personalAvailable: true };
  } catch {
    return { scopes, personalAvailable: false };
  }
}
