/**
 * The one preload for every Kelpie window. Exposes `window.kelpie` with three
 * fixed channels; renderers never see ipcRenderer itself.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

import type { KelpieBridge, Push, UiCommand, UiRequest } from '../shared/ipc.ts';

const CH_PUSH = 'kelpie:push';
const CH_SEND = 'kelpie:send';
const CH_INVOKE = 'kelpie:invoke';

const bridge: KelpieBridge = {
  send(cmd: UiCommand) {
    ipcRenderer.send(CH_SEND, cmd);
  },
  invoke(req: UiRequest) {
    return ipcRenderer.invoke(CH_INVOKE, req);
  },
  on(listener: (push: Push) => void) {
    const wrapped = (_event: IpcRendererEvent, push: Push) => listener(push);
    ipcRenderer.on(CH_PUSH, wrapped);
    return () => {
      ipcRenderer.removeListener(CH_PUSH, wrapped);
    };
  },
  platform: process.platform,
};

contextBridge.exposeInMainWorld('kelpie', bridge);
