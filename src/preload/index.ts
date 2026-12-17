import { contextBridge, ipcRenderer } from 'electron'

type Unsubscribe = () => void

function on(channel: string, cb: (...args: unknown[]) => void): Unsubscribe {
  const listener = (_e: Electron.IpcRendererEvent, ...args: unknown[]): void => cb(...args)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  platform: process.platform,
  /** Modo de screenshots da etapa 1: a tela usa os dados de exemplo. */
  mockData: process.argv.includes('--paulooza-mock'),
  /** Endereço e token do motor local (espera ele ficar pronto). */
  engineInfo: (): Promise<{ url: string; token: string }> => ipcRenderer.invoke('engine:info'),
  /** Escolher uma pasta no Finder. */
  chooseFolder: (current?: string): Promise<string | null> => ipcRenderer.invoke('dialog:choose-folder', current),
  onToggleTerminal: (cb: () => void): Unsubscribe => on('ui:toggle-terminal', cb),
  onSetVariant: (cb: (id: string) => void): Unsubscribe => on('ui:set-variant', (id) => cb(id as string)),
  onOpenVariants: (cb: () => void): Unsubscribe => on('ui:open-variants', cb),
  onOpenFonts: (cb: () => void): Unsubscribe => on('ui:open-fonts', cb),
  variantChanged: (id: string): void => ipcRenderer.send('ui:variant-changed', id),
  /** Clique numa notificação: abrir esta conversa. */
  onOpenConversation: (cb: (p: { profileId: string; conversationId: string }) => void): Unsubscribe =>
    on('ui:open-conversation', (p) => cb(p as { profileId: string; conversationId: string })),
  /** Conversa aberta agora (para não notificar o que o Paulo já está vendo). */
  currentConversation: (id: string | null): void => ipcRenderer.send('ui:current-conversation', id)
}

contextBridge.exposeInMainWorld('paulooza', api)

export type PauloozaApi = typeof api
