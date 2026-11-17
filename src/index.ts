/**
 * pi-obsidian-wiki扩展入口（v2）
 * 提供wiki知识库搜索与读取功能
 */
import { type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { wikiSearch, wikiSearchTool } from './tools/wiki-search.mjs';
import { wikiRead, wikiReadTool } from './tools/wiki-read.mjs';

export default function (pi: ExtensionAPI) {
  // 检查环境变量
  const wikiHome = process.env.WIKI_HOME;
  
  if (!wikiHome) {
    console.warn('[pi-obsidian-wiki] ⚠️  WIKI_HOME environment variable is not set');
    console.warn('[pi-obsidian-wiki] Tools will require explicit vault path parameter');
    console.warn('[pi-obsidian-wiki] Run ./scripts/setup-wiki-env.sh to configure systemd drop-in');
  } else {
    console.log(`[pi-obsidian-wiki] ✓ WIKI_HOME: ${wikiHome}`);
  }
  
  // 注册wiki_search工具
  pi.registerTool({
    ...wikiSearchTool,
    handler: async (params: any) => {
      return wikiSearch(params);
    }
  });
  
  // 注册wiki_read工具
  pi.registerTool({
    ...wikiReadTool,
    handler: async (params: any) => {
      return wikiRead(params);
    }
  });
  
  console.log('[pi-obsidian-wiki] ✓ wiki_search and wiki_read tools registered');
}
