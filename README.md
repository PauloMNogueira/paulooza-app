# Paulooza

App de Mac para conversar com o Claude Code: perfis com contas separadas (ex.: Pessoal e Trabalho),
projetos com memória, cópias isoladas (git worktree) quando a pasta está ocupada, workers em paralelo,
Painel do projeto em quadro, lembretes, agentes com horário, terminal e Painel do Jira.
A especificação é o [SPEC.md](SPEC.md).

Requisitos: macOS (Apple Silicon), Node 24 e uma conta do Claude (Claude Code).

## Rodar

```sh
npm install
npm run dev          # app em modo de desenvolvimento
npm run instalar     # atualiza o /Applications/Paulooza.app (ver "Atualizar o Paulooza")
npm run build:mac    # só gera dist/mac-arm64/Paulooza.app, sem instalar (assinado ad-hoc)
npm run screenshots         # regera as capturas em docs/etapa1/ (dados de exemplo)
npm run screenshots:fontes  # regera as capturas em docs/etapa1/fontes/
npm run screenshots:etapa2  # capturas em docs/etapa2/ com o Claude Code de verdade (gasta cota)
npm run screenshots:etapa3  # capturas em docs/etapa3/ (perfis e contas)
npm run screenshots:etapa4  # capturas em docs/etapa4/ (o "+" inteligente)
npm run screenshots:etapa10 # capturas em docs/etapa10/ (Painel do Jira, com um Jira de mentira)
npm run screenshots:etapa11 # capturas em docs/etapa11/ (tela Claude; lê o ~/.claude e clona ~/trabalho/agent-skills, nada vai ao time)
npm run typecheck
```

Cada perfil tem a sua conta do Claude, num `CLAUDE_CONFIG_DIR` próprio dentro da pasta de dados
(`motor/perfis/<perfil>/claude/`). Para conectar: clique no nome do perfil no topo da lateral e
em "Conectar conta" (abre o login do Claude Code no navegador). Ou use "Usar a conta já logada
neste Mac", que usa o `~/.claude` sem copiar nada.
Os dados ficam em `~/Library/Application Support/Paulooza/motor/` (`PAULOOZA_DATA_DIR` troca a pasta).

Se o `npm install` deixar o Electron pela metade (`Electron failed to install correctly`), o zip
já baixado fica em `~/Library/Caches/electron/`; descompacte em `node_modules/electron/dist` e
crie `node_modules/electron/path.txt` com `Electron.app/Contents/MacOS/Electron`.

## Atualizar o Paulooza

O jeito único é `npm run instalar`. Nada de `dist-novo`, `dist-novo2`: o app de uso fica sempre em
`/Applications/Paulooza.app`.

1. Gera o build numa pasta temporária (`~/Library/Caches/dev.paulo.paulooza/instalar/`), com a
   versão da tag git (`git describe --tags`: `v0.11.0`, `v0.11.0-3-gabc123`; sem tag, `dev-<hash>`).
2. Confere o bundle id `dev.paulo.paulooza` e a assinatura ad-hoc com ele (`build/after-sign.cjs`).
3. Se o Paulooza estiver aberto com **alguma conversa trabalhando**, não fecha: lista as conversas e
   pergunta se pode agendar. Agendado, um processo em segundo plano espera nenhuma conversa estar
   trabalhando (duas leituras seguidas, a cada 15 s) e instala sozinho. Log em
   `~/Library/Logs/Paulooza/instalar.log`.
4. Livre: fecha o app (como o Cmd+Q; o motor grava o que falta), troca o `/Applications/Paulooza.app`
   de uma vez (`renamex_np` com troca atômica) e reabre se ele estava aberto.

```sh
npm run instalar                 # instala agora; ocupado: pergunta se agenda
npm run instalar -- --agendar    # ocupado: agenda sem perguntar
npm run instalar -- --esperar    # ocupado: espera neste terminal
npm run instalar -- --abrir      # abre no fim mesmo se estava fechado
npm run instalar -- --cancelar   # cancela a instalação agendada
```

Os dados não mudam: a pasta de dados (`~/Library/Application Support/Paulooza/motor/`), o Keychain
(lido pelo `/usr/bin/security`, então trocar o app não pede acesso de novo) e as permissões de
notificação (presas ao bundle id). A versão aparece no canto inferior direito da janela e em
**Paulooza › Sobre o Paulooza**, com a data do build.

## Atalhos

- `⌘J`: abre e fecha o painel de terminal (por enquanto só um espaço reservado).
- Identidade padrão: **Lava** com **Bricolage Grotesque** no logo e nos títulos.
- `⌘⇧I` / `⌘⇧F`: telas de teste de identidades e de fontes de display, só no menu **Desenvolvimento**.
- **Desenvolvimento → Tema**: força claro/escuro (o padrão segue o sistema).

## Estrutura

- `src/engine`: o **motor** (SPEC seção 18), um processo Node com API HTTP + WebSocket que só
  escuta em 127.0.0.1 e exige o token local gerado pelo app a cada abertura. Roda as conversas
  com `@anthropic-ai/claude-agent-sdk` (`runner.ts`), guarda o estado em JSON (`store.ts`) e
  resume as ferramentas em português (`tools.ts`). Dá para rodar sozinho:
  `PAULOOZA_TOKEN=x PAULOOZA_DATA_DIR=/tmp/p node out/main/engine.js`.
- `src/engine/placer.ts`: o "+" inteligente (chamada curta ao Claude; pastas só nas raízes).
- `src/engine/jira-*.ts`: Painel do Jira. `jira-mcp.ts` (MCP da Atlassian, OAuth, Keychain via
  `keychain.ts`), `jira-service.ts` (quadro, transições, contexto), `jira-board.ts` (lógica pura,
  testada em `jira.test.ts`), `jira-proxy.ts` (o Jira como MCP das conversas) e `jira-fake.ts`
  (Jira de mentira para testes e capturas, ligado só por `PAULOOZA_JIRA_FAKE=1`).
- `src/engine/claude-*.ts`: tela Claude (etapa 11). `claude-files.ts` (ler, escrever e copiar skills,
  agentes, comandos e MCPs sem segredos; lixeira), `claude-cli.ts` (plugins e MCPs pelo próprio
  Claude Code, nunca no `~/.claude`), `claude-team.ts` (repositório do time: branch, commit local,
  push só com confirmação) e `claude-config.ts` (a visão com a origem de cada item, importar do Mac,
  adicionar, repositório git), testados em `claude-config.test.ts`.
- `src/engine/accounts.ts`: contas dos perfis (`claude auth status` e `claude auth login`).
- `src/main`: janela, menu, início do motor (`engine-process.ts`) e os modos de screenshots.
- `src/renderer/src/api`: contrato com o motor (`types.ts`, usado pelos dois lados) e o cliente
  real (`engine-client.ts`). O `mock-client.ts` fica só para as capturas da etapa 1.
- `src/renderer/src/identity.tsx`: as 3 identidades (paleta, fonte de display, manchas).
- `src/renderer/src/components`: lateral (arrastar para reordenar), conversa
  (`Conversation.tsx`), configurações do projeto, Painel, boas-vindas, telas de teste e terminal.

## Rotas do motor

Todas com `Authorization: Bearer <token>`. Eventos ao vivo em `ws://127.0.0.1:<porta>/eventos?token=<token>`.

| Método | Rota | O quê |
|---|---|---|
| GET | `/perfis` | perfis (conta, pastas-raiz, instruções), projetos e conversas |
| PATCH | `/perfis/:id` | pastas-raiz, instruções, modo da conta, repositório do time |
| POST | `/perfis/:id/conta/verificar` | lê o status da conta de novo |
| POST | `/perfis/:id/conta/entrar` | abre o login do Claude Code no navegador |
| POST | `/perfis/:id/conta/cancelar` | cancela o login em andamento |
| GET/PUT | `/ordem` | ordem manual da lateral |
| POST | `/perfis/:id/conversas` | "+" do perfil: decide o projeto pela primeira mensagem e já envia |
| POST | `/perfis/:id/projetos` | novo projeto |
| PATCH | `/projetos/:id` | nome, pastas, modo de permissão |
| POST | `/projetos/:id/conversas` | nova conversa (entra no fim) |
| PATCH | `/conversas/:id` | renomear; levar para outro projeto (`projectId`, `index`) |
| GET/POST | `/conversas/:id/mensagens` | mensagens / enviar (texto + anexos) |
| POST | `/conversas/:id/interromper` | interromper a resposta |
| POST | `/conversas/:id/permissoes/:pedido` | permitir, permitir sempre ou negar |
| POST | `/conversas/:id/visto` | o Paulo viu o que esperava por ele |
| POST/GET | `/anexos`, `/anexos/:id` | subir e ver imagens e PDFs |
| GET/PATCH | `/jira` | conexão com o Jira (site, usuário) / filtro por projeto |
| POST | `/jira/conectar`, `/jira/cancelar`, `/jira/desconectar` | login OAuth da Atlassian no navegador |
| GET | `/jira/quadro` | os cards do Paulo em colunas (`?novo=1` busca de novo) |
| GET/POST | `/jira/cards/:chave/transicoes` | mudanças possíveis com os campos obrigatórios / mover |
| POST | `/jira/cards/:chave/conversa` | conversa no Trabalho com o contexto do card |
| POST | `/mcp/atlassian` | o Jira como MCP para as conversas do Trabalho (proxy local) |
| GET | `/perfis/:id/claude` | skills, agentes, MCPs, plugins e `CLAUDE.md` do perfil, com a origem |
| GET | `/perfis/:id/claude/item?id=` | o conteúdo de um item |
| PUT | `/perfis/:id/claude/instrucoes` | grava o `CLAUDE.md` da conta do perfil |
| GET/POST | `/perfis/:id/claude/mac`, `/mac/importar` | o que dá para trazer do `~/.claude` / trazer (`ids` ou `"tudo"`) |
| POST | `/perfis/:id/claude/itens` | adicionar pelo formulário (destino perfil, projeto ou time) |
| POST | `/perfis/:id/claude/criar-com-claude` | abre a conversa que escreve o item no lugar certo |
| POST | `/perfis/:id/claude/excluir` | manda para a lixeira |
| POST | `/perfis/:id/claude/plugins` | ativar, desativar ou desinstalar um plugin |
| POST | `/perfis/:id/claude/repositorio`, `/repositorio/instalar` | olhar um repositório git ou plugin / instalar |
| GET/POST | `/perfis/:id/claude/time`, `/time/enviar`, `/time/descartar` | envio preparado para o repositório do time do perfil (`repoTime`) / push (exige `confirmo: true`) / descartar |
| GET/POST | `/perfis/:id/claude/lixeira`, `/lixeira/:item/restaurar` | lixeira (30 dias) / restaurar |
