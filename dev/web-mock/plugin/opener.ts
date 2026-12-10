// Mock of `@tauri-apps/plugin-opener`: URLs open in a new tab, paths are only logged.
export async function openUrl(url: string | URL): Promise<void> {
  window.open(String(url), "_blank", "noopener");
}
export async function openPath(path: string): Promise<void> {
  console.info("[web-mock] openPath", path);
}
export async function revealItemInDir(path: string | string[]): Promise<void> {
  console.info("[web-mock] revealItemInDir", path);
}
