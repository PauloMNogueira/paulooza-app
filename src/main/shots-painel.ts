// Capturas do Painel em que o Paulo mexe pela tela (criar, arrastar, editar, excluir), com o motor de verdade.
// Não precisa de conta do Claude: as tarefas entram pela API do motor e pelo mouse.
//   npm run screenshots:painel
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Painel = { colunas: { id: string; cards: { id: string; titulo: string; tipo: string }[] }[] }

export async function takePainelScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.setFocusable(false)
  win.showInactive()
  await wait(1200)
  const { url, token } = await engineInfo()
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
    return (res.status === 204 ? undefined : await res.json()) as T
  }
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const until = async (code: string, timeout = 10_000): Promise<void> => {
    const start = Date.now()
    while (!(await js<boolean>(code))) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${code}`)
      await wait(150)
    }
  }
  const shot = async (name: string, theme: 'light' | 'dark' = 'light'): Promise<void> => {
    nativeTheme.themeSource = theme
    await wait(500)
    win.webContents.invalidate()
    await wait(200)
    await win.webContents.capturePage()
    await wait(150)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('screenshot', name)
  }
  const check = (ok: boolean, what: string): void => {
    console.log(ok ? 'ok   ' : 'FALHOU', what)
    if (!ok) throw new Error(what)
  }
  const titulos = (p: Painel, col: string): string[] => p.colunas.find((c) => c.id === col)!.cards.map((c) => c.titulo)
  const telaTitulos = (col: string): Promise<string[]> =>
    js(`[...document.querySelectorAll('.board-col.col-${col} .board-card .bc-title')].map((e) => e.textContent)`)
  const centro = (sel: string): Promise<{ x: number; y: number }> =>
    js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  const arrastar = async (de: { x: number; y: number }, para: { x: number; y: number }): Promise<void> => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x: de.x, y: de.y, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 12; i++) {
      win.webContents.sendInputEvent({
        type: 'mouseMove',
        x: Math.round(de.x + ((para.x - de.x) * i) / 12),
        y: Math.round(de.y + ((para.y - de.y) * i) / 12),
        button: 'left'
      })
      await wait(30)
    }
    await wait(150)
    win.webContents.sendInputEvent({ type: 'mouseUp', x: para.x, y: para.y, button: 'left', clickCount: 1 })
    await wait(600)
  }

  await js(`window.__paulooza.select({ profile: 'pessoal' })`)
  const proj = await api<{ id: string }>('POST', '/perfis/pessoal/projetos', { name: 'Site dos vinhos' })
  const base = `/projetos/${proj.id}/painel/tarefas`
  for (const t of [
    { titulo: 'Carta de tintos', resumo: 'Preços revisados com o fornecedor.' },
    { titulo: 'Fotos dos rótulos' },
    { titulo: 'Texto da página inicial' }
  ])
    await api('POST', base, t)
  let p = await api<Painel>('POST', base, { titulo: 'Publicar no domínio novo', coluna: 'voce' })
  const id = (t: string): string => p.colunas.flatMap((c) => c.cards).find((c) => c.titulo === t)!.id
  p = await api<Painel>('PATCH', `${base}/${id('Carta de tintos')}`, { coluna: 'andamento' })
  p = await api<Painel>('PATCH', `${base}/${id('Texto da página inicial')}`, { posicao: 0 })
  check(titulos(p, 'afazer').join('|') === 'Texto da página inicial|Fotos dos rótulos', 'API: reordenar dentro da coluna')
  check(titulos(p, 'andamento').join('|') === 'Carta de tintos', 'API: mudar de coluna')
  const worker = await api<{ status: number }>('POST', `/projetos/${proj.id}/painel/tarefas`, { titulo: '' }).catch((e: Error) => e)
  check(worker instanceof Error && /400/.test(worker.message), 'API: título vazio é recusado')

  win.setSize(1440, 900)
  await js(`window.__paulooza.select({ profile: 'pessoal', selection: { kind: 'painel', projectId: ${JSON.stringify(proj.id)} } })`)
  await until(`document.querySelectorAll('.board-card.is-tarefa').length === 4`)
  check((await telaTitulos('afazer')).join('|') === 'Texto da página inicial|Fotos dos rótulos', 'tela: mesma ordem do motor')
  await shot('01-quadro')
  await shot('01-quadro-escuro', 'dark')

  // Arrastar "Fotos dos rótulos" para Em andamento, embaixo de "Carta de tintos".
  const de = await centro('.board-col.col-afazer .board-card.is-tarefa:nth-of-type(2)')
  const alvo = await js<{ x: number; y: number }>(
    `(() => { const r = document.querySelector('.board-col.col-andamento').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 20) } })()`
  )
  await arrastar(de, alvo)
  await until(`document.querySelectorAll('.board-col.col-andamento .board-card.is-tarefa').length === 2`)
  p = await api<Painel>('GET', `/projetos/${proj.id}/painel`)
  check(titulos(p, 'andamento').join('|') === 'Carta de tintos|Fotos dos rótulos', 'mouse: arrastar para outra coluna chega ao motor')

  // Reordenar arrastando: "Fotos dos rótulos" para cima de "Carta de tintos".
  await arrastar(
    await centro('.board-col.col-andamento .board-card.is-tarefa:nth-of-type(2)'),
    await centro('.board-col.col-andamento .board-card.is-tarefa:nth-of-type(1)')
  )
  await wait(400)
  p = await api<Painel>('GET', `/projetos/${proj.id}/painel`)
  check(titulos(p, 'andamento').join('|') === 'Fotos dos rótulos|Carta de tintos', 'mouse: reordenar dentro da coluna')

  // Nova tarefa pelo + da coluna.
  await js(`document.querySelector('.board-col.col-afazer .board-add').click()`)
  await until(`!!document.querySelector('.bc-form input')`)
  await js(`(() => {
    const set = (el, v) => { Object.getOwnPropertyDescriptor(el.__proto__, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
    set(document.querySelector('.bc-form input'), 'Carta de espumantes')
    set(document.querySelector('.bc-form textarea'), 'Separar por país.')
  })()`)
  await shot('02-nova-tarefa')
  await js(`document.querySelector('.bc-form button[type=submit]').click()`)
  await until(`[...document.querySelectorAll('.bc-title')].some((e) => e.textContent === 'Carta de espumantes')`)
  p = await api<Painel>('GET', `/projetos/${proj.id}/painel`)
  check(titulos(p, 'afazer').includes('Carta de espumantes'), 'tela: criar tarefa chega ao motor')

  // Menu do card.
  await js(`document.querySelector('.board-col.col-voce .board-card.is-tarefa .bc-more').click()`)
  await until(`!!document.querySelector('.menu')`)
  await shot('03-menu-do-card')
  await js(`[...document.querySelectorAll('.menu-item')].find((b) => b.textContent.includes('Excluir')).click()`)
  await until(`!!document.querySelector('.bc-confirm')`)
  await shot('04-excluir')
  await js(`document.querySelector('.bc-confirm .btn-danger').click()`)
  await until(`!document.querySelector('.board-col.col-voce .board-card.is-tarefa')`)
  p = await api<Painel>('GET', `/projetos/${proj.id}/painel`)
  check(titulos(p, 'voce').length === 0, 'tela: excluir chega ao motor')

  // Editar.
  await js(`document.querySelector('.board-col.col-afazer .board-card.is-tarefa .bc-more').click()`)
  await until(`!!document.querySelector('.menu')`)
  await js(`[...document.querySelectorAll('.menu-item')].find((b) => b.textContent.includes('Editar')).click()`)
  await until(`!!document.querySelector('.bc-form input')`)
  await shot('05-editar')
  await js(`(() => {
    const el = document.querySelector('.bc-form input')
    Object.getOwnPropertyDescriptor(el.__proto__, 'value').set.call(el, 'Carta de espumantes e rosés')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.bc-form button[type=submit]').click()
  })()`)
  await until(`[...document.querySelectorAll('.bc-title')].some((e) => e.textContent === 'Carta de espumantes e rosés')`)
  await shot('06-depois', 'light')
  nativeTheme.themeSource = 'system'
  console.log('pronto')
  app.exit(0)
}
