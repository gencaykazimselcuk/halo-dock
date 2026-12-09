// Mock of `@tauri-apps/api/app`.
export const getVersion = async (): Promise<string> => "3.0.0-web";
export const getName = async (): Promise<string> => "Halo";
export const getTauriVersion = async (): Promise<string> => "2.0.0";
export const getIdentifier = async (): Promise<string> => "dev.halo.dock";
export const getBundleType = async (): Promise<string> => "nsis";
export const show = async (): Promise<void> => undefined;
export const hide = async (): Promise<void> => undefined;
export const setTheme = async (_theme?: string | null): Promise<void> => undefined;
export const defaultWindowIcon = async (): Promise<null> => null;
