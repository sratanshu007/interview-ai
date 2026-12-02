// Contract between the Electron main process and the sandboxed renderer (exposed by preload).

export type WindowMode = 'compact' | 'expanded';
export type MicAccess = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';

export interface BootConfig {
  port: number;
  token: string;
  version: string;
  platform: NodeJS.Platform;
  encryption: 'os-keychain' | 'file-key';
  dataDir: string;
}

export interface WindowState {
  mode: WindowMode;
  alwaysOnTop: boolean;
  opacity: number;
}

export interface DesktopApi {
  boot(): Promise<BootConfig>;
  window: {
    getState(): Promise<WindowState>;
    setMode(mode: WindowMode): Promise<WindowState>;
    setAlwaysOnTop(on: boolean): Promise<WindowState>;
    setOpacity(opacity: number): Promise<WindowState>;
    minimize(): Promise<void>;
    close(): Promise<void>;
  };
  mic: {
    /** Triggers the OS permission prompt where one exists (macOS). */
    requestAccess(): Promise<MicAccess>;
    status(): Promise<MicAccess>;
  };
  saveText(suggestedName: string, content: string): Promise<string | null>;
  openExternal(url: string): Promise<boolean>;
  openDataDir(): Promise<void>;
}

declare global {
  interface Window {
    desktop: DesktopApi;
  }
}
