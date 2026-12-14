import { belongsToNestedVault } from '../vault-files.mjs';

export { belongsToNestedVault };

export function ownedPages(vaultPath, files) {
  return Object.entries(files).filter(([relativePath]) => !belongsToNestedVault(vaultPath, relativePath));
}
