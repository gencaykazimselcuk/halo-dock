// Web & file tools: the backend's open_target (http(s) URLs, well-known folders) and open_path (Explorer).

import { ipc } from "../../lib/ipc";
import { KNOWN_FOLDERS } from "./defs";
import { badArgs, oneOf, reqStr, type ToolRun } from "./util";

/** Only http(s) URLs; anything else (file:, javascript:, custom schemes) is refused. */
export function webUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:(\/\/|[^\d])/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    badArgs(`"${raw}" is not a valid URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") badArgs(`only http:// and https:// URLs can be opened, not ${url.protocol}`);
  if (!url.hostname) badArgs(`"${raw}" has no host`);
  return url.href;
}

export const webTools = {
  open_url: async (args) => {
    const url = webUrl(reqStr(args, "url", 2000));
    await ipc.openTarget(url);
    return `Opened ${url} in the browser.`;
  },

  web_search: async (args) => {
    const query = reqStr(args, "query", 500);
    // Same engine as the Search widget's web fallback.
    await ipc.openTarget(`https://www.bing.com/search?q=${encodeURIComponent(query)}`);
    return `Opened a web search for "${query}" in the browser.`;
  },

  open_folder: async (args) => {
    const folder = oneOf(args, "folder", KNOWN_FOLDERS, { required: true }) as string;
    await ipc.openTarget(folder);
    return `Opened ${folder.replace("-", " ")} in File Explorer.`;
  },

  open_path: async (args) => {
    const path = reqStr(args, "path", 1000);
    if (/^[a-z][a-z\d+.-]+:\/\//i.test(path)) badArgs("open_path takes a local path; use open_url for web addresses");
    await ipc.openPath(path);
    return `Showed ${path} in File Explorer.`;
  },
} satisfies Record<string, ToolRun>;
