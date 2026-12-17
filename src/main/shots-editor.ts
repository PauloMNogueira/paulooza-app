// Capturas do editor de markdown do painel da direita (SPEC 17b, item 2b), com o motor de
// verdade (sem mandar mensagem: não gasta cota). O arquivo de exemplo fica na pasta de dados
// das capturas (dentro de ~/projetos, ignorada pelo git).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=editor PAULOOZA_DATA_DIR=<dados novos>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const SPEC = `# Desconto por foto

Spec escrita pelo worker da etapa **Spec**. Revise e aprove arrastando o card para Pronto.

## Objetivo

O cliente tira uma foto do cupom fiscal e ganha desconto na próxima compra.

## Regras

| Regra | Valor |
|---|---|
| Desconto | 5% |
| Validade | 30 dias |

## Tasks

- [ ] T1 · Tela da câmera
  Abrir a câmera e enquadrar o cupom.
- [ ] T2 · Leitura do cupom
  Extrair CNPJ, data e valor.
- [x] T3 · Regras de desconto
  Calcular e guardar o cupom de desconto.

Veja também [o design](design.md).
`

export async function takeEditorScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.setFocusable(false)
  win.setIgnoreMouseEvents(true)
  win.showInactive()
  await wait(1200)
  const { url, token } = await engineInfo()
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${await res.text()}`), { status: res.status })
    return (res.status === 204 || res.status === 202 ? undefined : await res.json()) as T
  }
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const until = async (code: string, timeout = 20_000): Promise<void> => {
    const start = Date.now()
    while (!(await js<boolean>(code))) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${code}`)
      await wait(200)
    }
  }
  const shot = async (name: string, theme: 'light' | 'dark' = 'light'): Promise<void> => {
    nativeTheme.themeSource = theme
    await wait(700)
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

  const pasta = join(process.env.PAULOOZA_DATA_DIR!, 'exemplo', 'docs')
  mkdirSync(pasta, { recursive: true })
  const spec = join(pasta, 'spec.md')
  writeFileSync(spec, SPEC)
  writeFileSync(join(pasta, 'design.md'), '# Design\n\nComo a leitura do cupom funciona.\n')

  const proj = await api<{ id: string }>('POST', '/perfis/pessoal/projetos', { name: 'Desconto por foto' })
  const conv = await api<{ id: string }>('POST', `/projetos/${proj.id}/conversas`)
  await api('PATCH', `/conversas/${conv.id}`, { title: 'Spec do desconto' })

  // Segurança: fora das pastas e tipo errado são recusados.
  const recusa = async (caminho: string): Promise<number> =>
    api('GET', `/arquivo?conversa=${conv.id}&caminho=${encodeURIComponent(caminho)}`).then(
      () => 200,
      (e: { status?: number }) => e.status ?? 0
    )
  check((await recusa('/etc/hosts')) === 403, 'arquivo que não é markdown é recusado')
  check((await recusa('/private/etc/x.md')) === 403, 'markdown fora das pastas é recusado')

  await js(`window.__paulooza.select(${JSON.stringify({ profile: 'pessoal', selection: { kind: 'conversa', id: conv.id } })})`)
  await wait(600)
  await js(`window.dispatchEvent(new CustomEvent('paulooza:abrir-arquivo', { detail: { caminho: ${JSON.stringify(spec)}, conversationId: ${JSON.stringify(conv.id)} } }))`)
  await until(`!!document.querySelector('.md-leitura h1')`)
  check(await js<boolean>(`document.querySelector('.rp-aba.on')?.textContent.includes('spec.md')`), 'abriu na aba spec.md')
  await shot('01-ver')
  await shot('02-ver-escuro', 'dark')

  // Marcar a T1 na leitura grava no disco.
  await js(`document.querySelectorAll('.md-leitura input[type=checkbox]')[0].click()`)
  await wait(1200)
  check(readFileSync(spec, 'utf8').includes('- [x] T1 · Tela da câmera'), 'marcar a tarefa na leitura grava no arquivo')

  // Editar: muda o texto sem salvar.
  await js(`[...document.querySelectorAll('.md-modos button')].find((b) => b.textContent === 'Editar').click()`)
  await until(`!!document.querySelector('.md-fonte')`)
  await js(`(() => {
    const el = document.querySelector('.md-fonte')
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(el, el.value.replace('| Desconto | 5% |', '| Desconto | 10% |'))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await until(`document.querySelector('.md-estado').textContent.includes('Não salvo')`)
  check(await js<boolean>(`!!document.querySelector('.rp-aba.on .rp-sujo')`), 'a aba mostra que há mudança não salva')
  await shot('03-editar')

  // Um worker escreve no arquivo enquanto o Paulo edita: aviso de conflito.
  await wait(300)
  writeFileSync(spec, readFileSync(spec, 'utf8') + '\n## Dúvidas\n\n- Vale para cupom de outra loja?\n')
  await until(`!!document.querySelector('.md-conflito')`, 10_000)
  await shot('04-mudou-no-disco')

  // "Manter a minha": grava por cima.
  await js(`[...document.querySelectorAll('.md-conflito button')].find((b) => b.textContent === 'Manter a minha').click()`)
  await until(`!document.querySelector('.md-conflito')`)
  await wait(400)
  const final = readFileSync(spec, 'utf8')
  check(final.includes('| Desconto | 10% |') && !final.includes('Dúvidas'), '"Manter a minha" grava a versão do Paulo')

  // Sem mudança local, o que o worker escrever aparece sozinho.
  writeFileSync(spec, final + '\n## Notas\n\nAtualizado pelo worker.\n')
  await js(`[...document.querySelectorAll('.md-modos button')].find((b) => b.textContent === 'Ver').click()`)
  await until(`[...document.querySelectorAll('.md-leitura h2')].some((h) => h.textContent === 'Notas')`, 10_000)
  check(true, 'sem mudança local, a tela acompanha o disco')

  // Link para outro .md abre em outra aba.
  await js(`[...document.querySelectorAll('.md-leitura a')].find((a) => a.textContent === 'o design').click()`)
  await until(`document.querySelector('.rp-aba.on')?.textContent.includes('design.md')`)
  check(true, 'link para outro markdown abre em outra aba')

  // "+" lista os markdown da conversa (esta não tem pasta ainda).
  await js(`document.querySelector('.rp-mais .icon-btn').click()`)
  await until(`!!document.querySelector('.rp-menu')`)
  await shot('05-abrir-arquivo')

  nativeTheme.themeSource = 'system'
  app.exit(0)
}
