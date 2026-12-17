import { app, BrowserWindow, Menu, nativeTheme, ipcMain, shell, dialog } from 'electron'
import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { engineInfo, stopEngine } from './engine-process'
import { takeEtapa2Screenshots } from './shots-etapa2'
import { takeEtapa34Screenshots } from './shots-etapa34'
import { takeEtapa5Screenshots } from './shots-etapa5'
import { takeEtapa6Screenshots } from './shots-etapa6'
import { takeEtapa7Screenshots } from './shots-etapa7'
import { takeEtapa9Screenshots } from './shots-etapa9'
import { takePainelScreenshots } from './shots-painel'
import { takeFluxoScreenshots } from './shots-fluxo'
import { takeEtapa10Screenshots } from './shots-etapa10'
import { takeEtapa11Screenshots } from './shots-etapa11'
import { takeTerminalScreenshots } from './shots-terminal'
import { takeModeloScreenshots } from './shots-modelo'
import { takeGastoScreenshots } from './shots-gasto'
import { takeEditorScreenshots } from './shots-editor'
import { takeAgentesScreenshots } from './shots-agentes'
import { startNotifier, testNotification } from './notifier'

/** Screenshots da etapa 1 usam os dados de exemplo; os da etapa 2, o motor real. */
const SHOTS = process.env.PAULOOZA_SHOTS
const SHOTS_SET = process.env.PAULOOZA_SHOTS_SET
const REAL_SHOTS = ['etapa2', 'etapa3', 'etapa4', 'etapa5', 'etapa6', 'etapa7', 'etapa9', 'etapa10', 'etapa11', 'terminal', 'modelo', 'agentes', 'gasto', 'painel', 'editor', 'fluxo']
const MOCK = !!SHOTS && !REAL_SHOTS.includes(SHOTS_SET ?? '')

// Capturas e testes com dados próprios não dividem as preferências da janela com o app aberto do Paulo.
if (process.env.PAULOOZA_DATA_DIR) app.setPath('userData', join(process.env.PAULOOZA_DATA_DIR, 'electron'))

const VARIANTS = [
  { id: 'palco', label: 'Palco' },
  { id: 'recorte', label: 'Recorte' },
  { id: 'lava', label: 'Lava' }
] as const

let win: BrowserWindow | null = null
let currentVariant: string = 'lava'
/** Conversa aberta na tela (para não notificar o que o Paulo já está vendo). */
let currentConversation: string | null = null
/** Clique numa notificação com a janela fechada: abre quando a tela carregar. */
let pendingOpen: { profileId: string; conversationId: string } | null = null

/** Traz o app para a frente na conversa da notificação. */
function openConversation(profileId: string, conversationId: string): void {
  if (!win || win.isDestroyed()) {
    pendingOpen = { profileId, conversationId }
    createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
  send('ui:open-conversation', { profileId, conversationId })
}

function send(channel: string, ...args: unknown[]): void {
  win?.webContents.send(channel, ...args)
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    { role: 'appMenu', label: 'Paulooza' },
    { role: 'editMenu', label: 'Editar' },
    {
      label: 'Visualizar',
      submenu: [
        {
          label: 'Mostrar/ocultar terminal',
          accelerator: 'CmdOrCtrl+J',
          click: () => send('ui:toggle-terminal')
        },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Tela cheia' }
      ]
    },
    {
      label: 'Desenvolvimento',
      submenu: [
        {
          label: 'Identidade visual',
          submenu: VARIANTS.map((v) => ({
            label: v.label,
            type: 'radio' as const,
            checked: v.id === currentVariant,
            click: () => send('ui:set-variant', v.id)
          }))
        },
        {
          label: 'Comparar identidades',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => send('ui:open-variants')
        },
        {
          label: 'Comparar fontes de display',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: () => send('ui:open-fonts')
        },
        { type: 'separator' },
        {
          label: 'Tema',
          submenu: [
            { label: 'Seguir o sistema', type: 'radio', checked: true, click: () => (nativeTheme.themeSource = 'system') },
            { label: 'Claro', type: 'radio', click: () => (nativeTheme.themeSource = 'light') },
            { label: 'Escuro', type: 'radio', click: () => (nativeTheme.themeSource = 'dark') }
          ]
        },
        { type: 'separator' },
        { label: 'Testar notificação', click: () => testNotification((...a) => console.error(...a)) },
        { type: 'separator' },
        { role: 'reload', label: 'Recarregar', accelerator: 'Shift+CmdOrCtrl+R' },
        { role: 'toggleDevTools', label: 'Ferramentas de desenvolvedor', accelerator: 'Alt+CmdOrCtrl+I' }
      ]
    },
    { role: 'windowMenu', label: 'Janela' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'Paulooza',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161617' : '#f6f5f2',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      // No modo de screenshots a janela fica atrás das outras; sem isso o Chromium para de pintar.
      backgroundThrottling: !SHOTS,
      additionalArguments: MOCK ? ['--paulooza-mock'] : []
    }
  })

  win.on('ready-to-show', () => {
    if (!process.env.PAULOOZA_SHOTS) win?.show()
  })
  win.on('closed', () => {
    win = null
    currentConversation = null
  })
  win.webContents.on('did-finish-load', () => {
    if (!pendingOpen) return
    const p = pendingOpen
    pendingOpen = null
    setTimeout(() => send('ui:open-conversation', p), 400)
  })
  // Links das respostas abrem no navegador, mas só web e e-mail: nada de file://, esquemas de outros apps etc.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // A janela nunca sai da tela do app: link sem target vai para o navegador (com a mesma regra).
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:') || (process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))) return
    e.preventDefault()
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  if (SHOTS) {
    win.webContents.once('did-finish-load', () => {
      const run =
        SHOTS_SET === 'etapa2'
          ? takeEtapa2Screenshots(win!, resolve(SHOTS))
          : SHOTS_SET === 'etapa5'
            ? takeEtapa5Screenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'etapa6'
            ? takeEtapa6Screenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'etapa7'
            ? takeEtapa7Screenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'etapa9'
            ? takeEtapa9Screenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'etapa10'
            ? takeEtapa10Screenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'etapa11'
            ? takeEtapa11Screenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'terminal'
            ? takeTerminalScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'modelo'
            ? takeModeloScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'editor'
            ? takeEditorScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'gasto'
            ? takeGastoScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'agentes'
            ? takeAgentesScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'painel'
            ? takePainelScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'fluxo'
            ? takeFluxoScreenshots(win!, resolve(SHOTS))
            : SHOTS_SET === 'etapa3' || SHOTS_SET === 'etapa4'
            ? takeEtapa34Screenshots(win!, resolve(SHOTS), SHOTS_SET)
            : takeScreenshots(resolve(SHOTS))
      run.catch((err) => {
        console.error(err)
        app.exit(1)
      })
    })
  }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function takeScreenshots(outDir: string): Promise<void> {
  if (!win) return
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer gone]', d.reason))
  win.showInactive()
  await wait(800)

  const shot = async (name: string, state: Record<string, unknown>, theme: 'light' | 'dark'): Promise<void> => {
    nativeTheme.themeSource = theme
    await win!.webContents.executeJavaScript(`window.__paulooza.setState(${JSON.stringify(state)})`)
    await wait(900)
    win!.webContents.invalidate()
    await wait(300)
    await win!.webContents.capturePage() // descarta um quadro possivelmente antigo
    await wait(200)
    const img = await win!.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log('screenshot', name)
  }

  if (process.env.PAULOOZA_SHOTS_SET === 'fontes') {
    win.setSize(1440, 1120) // as 5 opções cabem inteiras numa captura
    await wait(400)
    await shot('fontes-claro', { variant: 'lava', view: 'fontes', font: 'bricolage' }, 'light')
    await shot('fontes-escuro', { variant: 'lava', view: 'fontes', font: 'bricolage' }, 'dark')
    for (const f of ['unbounded', 'oswald', 'righteous', 'fraunces', 'bricolage']) {
      await shot(`painel-${f}-claro`, { variant: 'lava', view: 'painel', font: f }, 'light')
      await shot(`painel-${f}-escuro`, { variant: 'lava', view: 'painel', font: f }, 'dark')
    }
    app.exit(0)
    return
  }

  if (process.env.PAULOOZA_SHOTS_SET === 'comando-longo') {
    // Cartão de permissão e linha de ferramenta com comando longo: nada passa da coluna.
    for (const [w, tag] of [[1280, ''], [900, '-estreito']] as const) {
      win.setSize(w, 860)
      await wait(400)
      for (const theme of ['light', 'dark'] as const) {
        const t = theme === 'light' ? 'claro' : 'escuro'
        await shot(`comando-longo${tag}-${t}`, { variant: 'lava', view: 'comando-longo', font: null }, theme)
      }
    }
    win.setSize(1280, 860)
    await shot('comando-longo-claro', { variant: 'lava', view: 'comando-longo', font: null }, 'light')
    await win.webContents.executeJavaScript(
      `document.querySelector('.tool-line').click(); document.querySelectorAll('.perm-more').forEach((b) => b.click())`
    )
    for (const theme of ['light', 'dark'] as const) {
      nativeTheme.themeSource = theme
      await wait(900)
      win.webContents.invalidate()
      await wait(300)
      await win.webContents.capturePage()
      await wait(200)
      const name = `comando-longo-aberto-${theme === 'light' ? 'claro' : 'escuro'}`
      writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
      console.log('screenshot', name)
    }
    app.exit(0)
    return
  }

  for (const v of VARIANTS) {
    for (const theme of ['light', 'dark'] as const) {
      await shot(`${v.id}-${theme === 'light' ? 'claro' : 'escuro'}`, { variant: v.id, view: 'conversa', font: null }, theme)
    }
  }
  await shot('painel-claro', { variant: 'palco', font: null, view: 'painel' }, 'light')
  await shot('painel-escuro', { variant: 'palco', font: null, view: 'painel' }, 'dark')
  await shot('worker-breadcrumb-claro', { variant: 'palco', font: null, view: 'worker' }, 'light')
  await shot('worker-breadcrumb-escuro', { variant: 'palco', font: null, view: 'worker' }, 'dark')
  await shot('terminal-aberto-claro', { variant: 'palco', font: null, view: 'conversa', terminal: true }, 'light')
  await shot('boas-vindas-claro', { variant: 'palco', font: null, view: 'inicio' }, 'light')
  await shot('identidades-claro', { variant: 'palco', font: null, view: 'identidades' }, 'light')
  await shot('identidades-escuro', { variant: 'palco', font: null, view: 'identidades' }, 'dark')
  await shot('pessoal-claro', { variant: 'palco', font: null, view: 'pessoal' }, 'light')
  app.exit(0)
}

ipcMain.on('ui:variant-changed', (_e, id: string) => {
  currentVariant = id
  buildMenu()
})

ipcMain.handle('engine:info', () => engineInfo())
ipcMain.on('ui:current-conversation', (_e, id: string | null) => {
  currentConversation = id
})
ipcMain.handle('dialog:choose-folder', async (_e, current?: string) => {
  const r = await dialog.showOpenDialog(win!, {
    title: 'Pasta do projeto',
    buttonLabel: 'Usar esta pasta',
    defaultPath: current ? current.replace(/^~(?=\/|$)/, homedir()) : homedir(),
    properties: ['openDirectory', 'createDirectory']
  })
  return r.canceled ? null : (r.filePaths[0] ?? null)
})

app.setName('Paulooza')
// Menu Paulooza › Sobre o Paulooza: versão (tag git) e data do build.
app.setAboutPanelOptions({
  applicationName: 'Paulooza',
  applicationVersion: __PAULOOZA_VERSION__,
  version: `build de ${__PAULOOZA_BUILD_DATE__}`,
  copyright: 'Um Orca mais simples, só do Paulo.'
})
app.whenReady().then(() => {
  if (!MOCK) void engineInfo().catch((err) => console.error('[app] motor não iniciou', err))
  // Rodando pelo código (sem empacotar), o Dock mostraria o ícone do Electron.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'build/icon.png'))
  buildMenu()
  createWindow()
  if (!MOCK && !SHOTS)
    startNotifier({
      engineInfo,
      window: () => (win && !win.isDestroyed() ? win : null),
      current: () => currentConversation,
      open: openConversation,
      log: (...a) => console.error(...a)
    })
  // Diagnóstico do .app empacotado: dispara uma notificação de teste ao abrir.
  if (process.env.PAULOOZA_TEST_NOTIFY) setTimeout(() => testNotification((...a) => console.error(...a)), 1500)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => stopEngine())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
