// Painel da direita: terminal de verdade na pasta da conversa (SPEC seção 12).
// O shell mora no motor (node-pty), um por conversa ou worker; aqui só desenha (xterm.js).
// Trocar de conversa troca de terminal; o anterior continua vivo e volta com o que tinha na tela.
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { SquareTerminal } from 'lucide-react'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { useClient } from '@/api'
import { teclaParaShell } from '@/terminal-teclas'

export type Estado = 'conectando' | 'aberto' | 'saiu' | 'erro'

// Cores ANSI legíveis nos dois temas (o amarelo puro some no fundo claro).
const ANSI_LIGHT: ITheme = {
  black: '#1d1c1a', red: '#c2410c', green: '#3f7d1f', yellow: '#a16207', blue: '#1478b8', magenta: '#c0266a', cyan: '#0e7490', white: '#8a867e',
  brightBlack: '#55524c', brightRed: '#dc2626', brightGreen: '#4d8f26', brightYellow: '#b45309', brightBlue: '#1a9bdb', brightMagenta: '#e0337a', brightCyan: '#0891b2', brightWhite: '#b9b6b0'
}
const ANSI_DARK: ITheme = {
  black: '#3a3a3c', red: '#fb7c4a', green: '#7bc950', yellow: '#ffd23f', blue: '#1ea7e8', magenta: '#ff3e8a', cyan: '#5ccfe6', white: '#d8d6d1',
  brightBlack: '#85827c', brightRed: '#ff9a70', brightGreen: '#9bdc76', brightYellow: '#ffe17a', brightBlue: '#5cc2f2', brightMagenta: '#ff73a9', brightCyan: '#8ae0f0', brightWhite: '#ffffff'
}

function themeFor(el: HTMLElement): ITheme {
  const css = getComputedStyle(el)
  const v = (name: string): string => css.getPropertyValue(name).trim()
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const accent = v('--accent') || '#F23D86'
  return {
    ...(dark ? ANSI_DARK : ANSI_LIGHT),
    background: v('--terminal-bg'),
    foreground: v('--text'),
    cursor: accent,
    cursorAccent: v('--terminal-bg'),
    selectionBackground: /^#[0-9a-f]{6}$/i.test(accent) ? `${accent}55` : 'rgba(128,128,128,0.35)'
  }
}

/** O terminal (sem moldura): o painel da direita (RightPanel) desenha as abas e a largura. */
export function TerminalView({
  conversationId,
  pasta,
  onInfo
}: {
  /** Conversa ou worker aberto; sem ele não há pasta para o terminal. */
  conversationId?: string
  pasta?: string
  /** Pasta e estado do shell, para o cabeçalho do painel. */
  onInfo?: (info: { label?: string; cwd?: string; estado: Estado }) => void
}): ReactElement {
  const client = useClient()
  const hostRef = useRef<HTMLDivElement>(null)
  const [estado, setEstado] = useState<Estado>('conectando')
  const [cwd, setCwd] = useState<string>()
  // Muda para abrir um shell novo depois que o anterior saiu.
  const [geracao, setGeracao] = useState(0)

  useEffect(() => {
    const host = hostRef.current
    if (!conversationId || !host) return
    let disposed = false
    let saiu = false
    let ws: WebSocket | null = null
    setEstado('conectando')
    setCwd(undefined)

    const term = new Terminal({
      fontFamily: "'SF Mono', Menlo, monospace",
      fontSize: 12,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      macOptionIsMeta: true,
      macOptionClickForcesSelection: true,
      allowTransparency: false,
      theme: themeFor(host)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri)))
    term.open(host)
    fit.fit()
    term.focus()

    const sendMsg = (m: unknown): void => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m))
    }
    term.onData((d) => {
      if (saiu) {
        if (d === '\r') setGeracao((g) => g + 1)
        return
      }
      sendMsg({ t: 'in', d })
    })
    // ⌘R manda ^R ao shell (busca no histórico); com o shell encerrado não faz nada.
    term.attachCustomKeyEventHandler((e) => {
      const d = teclaParaShell(e)
      if (d === undefined) return true
      e.preventDefault()
      if (!saiu) sendMsg({ t: 'in', d })
      return false
    })
    term.onResize(({ cols, rows }) => sendMsg({ t: 'resize', cols, rows }))

    void client
      .terminalUrl(conversationId, term.cols, term.rows)
      .then((url) => {
        if (disposed) return
        if (!url) {
          setEstado('erro')
          term.write('O terminal só funciona com o motor ligado (não nos dados de exemplo).\r\n')
          return
        }
        const sock = new WebSocket(url)
        ws = sock
        sock.onopen = () => !disposed && setEstado('aberto')
        sock.onmessage = (e) => {
          let m: { t: string; d?: string; code?: number; cwd?: string }
          try {
            m = JSON.parse(String(e.data))
          } catch {
            return
          }
          if (m.t === 'out' && m.d) term.write(m.d)
          else if (m.t === 'cwd') setCwd(m.cwd)
          else if (m.t === 'exit') {
            saiu = true
            setEstado('saiu')
            term.write('\r\n\x1b[2mO shell terminou. Enter abre outro.\x1b[0m\r\n')
          }
        }
        sock.onclose = () => {
          if (disposed || saiu) return
          setEstado('erro')
          term.write('\r\n\x1b[2mO terminal desconectou. Feche e abra o painel (⌘J) para tentar de novo.\x1b[0m\r\n')
        }
      })
      .catch((e: unknown) => {
        if (disposed) return
        setEstado('erro')
        term.write(`O terminal não abriu: ${e instanceof Error ? e.message : String(e)}\r\n`)
      })

    // Ajusta colunas e linhas ao tamanho do painel.
    let raf = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (!disposed && host.clientWidth > 0) fit.fit()
      })
    })
    ro.observe(host)

    // Tema do sistema mudou (claro/escuro).
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onScheme = (): void => {
      term.options.theme = themeFor(host)
    }
    mq.addEventListener('change', onScheme)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      mq.removeEventListener('change', onScheme)
      ws?.close()
      term.dispose()
    }
  }, [client, conversationId, geracao])

  const label = !conversationId ? undefined : cwd ? cwd.replace(/^\/Users\/[^/]+/, '~') : pasta
  useEffect(() => {
    onInfo?.({ label, cwd, estado })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label, cwd, estado])

  return (
    <>
      {conversationId ? (
        <div className="terminal-xterm" ref={hostRef} onClick={() => hostRef.current?.querySelector('textarea')?.focus()} />
      ) : (
        <div className="terminal-body">
          <div className="terminal-empty">
            <SquareTerminal size={28} strokeWidth={1.5} />
            <p>Abra uma conversa ativa para ter o terminal na pasta dela.</p>
            <p className="muted">
              <kbd>⌘</kbd> <kbd>J</kbd> abre e fecha
            </p>
          </div>
        </div>
      )}
    </>
  )
}
