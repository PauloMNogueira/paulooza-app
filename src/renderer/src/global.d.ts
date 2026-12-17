export {}

declare global {
  /** Versão do app (tag git) e data do build, gravadas pelo electron.vite.config.ts. */
  const __PAULOOZA_VERSION__: string
  const __PAULOOZA_BUILD_DATE__: string
}

declare global {
  interface Window {
    paulooza?: {
      platform: string
      mockData: boolean
      engineInfo: () => Promise<{ url: string; token: string }>
      chooseFolder: (current?: string) => Promise<string | null>
      onToggleTerminal: (cb: () => void) => () => void
      onSetVariant: (cb: (id: string) => void) => () => void
      onOpenVariants: (cb: () => void) => () => void
      onOpenFonts: (cb: () => void) => () => void
      variantChanged: (id: string) => void
      onOpenConversation?: (cb: (p: { profileId: string; conversationId: string }) => void) => () => void
      currentConversation?: (id: string | null) => void
    }
    __paulooza?: {
      setState: (s: { variant?: string; font?: string | null; view?: string; terminal?: boolean }) => void
      select?: (s: {
        profile?: 'pessoal' | 'trabalho'
        conversationId?: string
        selection?: import('./state').Selection
      }) => void
    }
  }
}
