import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../shared/ipc';

const call = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;

const api: DesktopApi = {
  boot: () => call('app:boot'),
  window: {
    getState: () => call('win:getState'),
    setMode: (m) => call('win:setMode', m),
    setAlwaysOnTop: (on) => call('win:setAlwaysOnTop', on),
    setOpacity: (o) => call('win:setOpacity', o),
    minimize: () => call('win:minimize'),
    close: () => call('win:close'),
  },
  mic: {
    requestAccess: () => call('mic:requestAccess'),
    status: () => call('mic:status'),
  },
  saveText: (name, content) => call('file:saveText', name, content),
  openExternal: (url) => call('shell:openExternal', url),
  openDataDir: () => call('shell:openDataDir'),
};

contextBridge.exposeInMainWorld('desktop', api);
