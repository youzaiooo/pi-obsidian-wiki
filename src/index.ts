import { truncateHead, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { registerWikiSearch } from './register.mjs';

export default function (pi: ExtensionAPI) {
  registerWikiSearch(pi, Type, truncateHead);
}
