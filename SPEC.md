# Paulooza — Especificação v1

Decidido com o Paulo em 05/12/2026. Um app de desktop, só dele, para conversar com vários Claude Code ao mesmo tempo, separando conta pessoal e conta do trabalho, e achando cada conversa sem esforço. É "um Orca mais simples".

## 1. Princípios

- **Só para o Paulo**, local no Mac. Sem login, nuvem, time ou permissões de usuário.
- **Só Claude Code** por baixo (SDK oficial `@anthropic-ai/claude-agent-sdk`). Nada de Codex/outros.
- **Ferramenta de uso diário**, pessoal e trabalho ao mesmo tempo.
- **Poucos conceitos**: Perfil → Projeto → Conversa. Não existe "bot", "item", "worker" nem "conector".
- **Nada se mexe sozinho** na lateral. Posição é memória.

## 2. Conceitos

| Conceito | O que é | Exemplo |
|---|---|---|
| **Perfil** | Uma conta do Claude + instruções gerais + pastas-raiz. São dois. | Pessoal, Trabalho |
| **Projeto** | Uma **frente de trabalho**: usa zero, uma ou várias pastas (serviços), tem memória, Painel e limite de uso opcional. As pastas são descobertas conforme o trabalho. | "Atualizar login Salesforce" (loja, customer, app-loja); "Desconto por foto" |
| **Conversas** | Projeto fixo de cada perfil, sem pasta, para ações rápidas. | "me avisa na Alexa" |
| **Conversa** | Uma sessão do Claude Code, presa a perfil + projeto. Não muda de conta depois de criada. | "NE-1234 retry PIX" |
| **Worker** | Conversa aberta por outra conversa para trabalhar em paralelo; pode rodar como um agente nomeado (ex.: Bill, Steve). | "NE-13369 backend" |
| **Painel** | Item fixo de todo projeto: o estado da frente ao vivo. | |

### Perfis

- **Pessoal**: conta pessoal do Claude; pasta-raiz `~/projetos`.
- **Trabalho**: conta do trabalho; pasta-raiz `~/trabalho`.
- Cada conta roda isolada com seu próprio `CLAUDE_CONFIG_DIR`. As duas funcionam ao mesmo tempo.
- Cada perfil tem as suas skills e MCPs (ex.: aviso na Alexa no Pessoal).

## 3. Interface

Estrutura do Discord, visual de app nativo de Mac (referência: OpenBot).

```
┌────┬────────────────────┬─────────────────────────────┬────────────┐
│ P  │ TRABALHO           │  NE-1234 retry PIX          │  Terminal  │
│    │ v loja             │                             │  (painel   │
│ T  │   ● NE-1234 retry  │   conversa com o Claude     │  opcional) │
│    │   ● review PR 87  2│                             │            │
│    │ v backoffice-api   │                             │            │
│    │   ○ bug login      │                             │            │
│ +  │ v Conversas        │  ───────────────────────    │            │
│    │   ○ dúvida AWS     │  [ escreva aqui...       ]  │            │
└────┴────────────────────┴─────────────────────────────┴────────────┘
```

- **Barra da esquerda**: os dois perfis, como servidores do Discord. Cada ícone mostra quantas conversas daquele perfil esperam o Paulo.
  - Quando alguma conversa ou worker do perfil está trabalhando, um reflexo de luz discreto atravessa a mancha do ícone (dentro dela, sem sombra nem halo) a cada ~4 s, mesmo sem nada esperando o Paulo (pedido de 07/12/2026). Com "reduzir movimento" no macOS, o reflexo fica parado.
- **Lateral**: projetos como categorias recolhíveis; conversas dentro; workers recuados embaixo da conversa que os criou (recolhíveis). Depois das conversas, o item fixo **Painel**; no fim, "Arquivadas" (recolhido).

```
v Atualizar login Salesforce
    # ajuste no customer
    # tela de login
       ├ tela de login · app        (trabalhando)
       └ tela de login · backend    (concluído)
    [painel] Painel
    > Arquivadas
```
- **Centro**: a conversa.
- **Direita**: painel opcional com terminal na pasta da conversa.
- **Sem seção de destaque no topo** ("Sugestões", "Esperando você"): o Paulo rejeitou; atrapalha achar as coisas.

### Ordem

- Projetos e conversas ficam na ordem em que o Paulo arrastar.
- Conversa nova entra **no fim** do projeto.
- **Nada sobe por atividade.**

### Status de cada conversa (ícone, nunca emoji)

| Estado | Visual |
|---|---|
| Trabalhando | indicador animado |
| Esperando você (respondeu, pediu permissão, travou) | indicador de atenção + contador; notificação do macOS |
| Pausado por limite de uso | ícone de pausa + "volta às 14h" |
| Parado | neutro |

### Visual

- Estilo **app nativo de Mac**: fonte do sistema (SF Pro), ícones **Lucide**, bastante respiro, cantos arredondados, quase nenhuma decoração.
- **Identidade inspirada no clima de festival (Lollapalooza)**, sem copiar logo, fonte ou arte deles:
  - **Identidade: Lava** (escolhida pelo Paulo na etapa 1, em 05/12/2026).
  - **Cores**: paleta Lava: rosa-choque `#FF3E8A`, tangerina `#FF8A00`, amarelo `#FFD23F`, azul-céu `#1EA7E8` e verde-limão `#7BC950`. Cada perfil tem a sua cor: **Pessoal rosa-choque** (`#F23D86`) e **Trabalho azul-céu** (`#1A9BDB`). Ela aparece no ícone do perfil, na seleção e nos botões. O resto da tela fica neutro.
  - **"Manchas"**: formas orgânicas lisas, de lâmpada de lava, só em momentos de marca: logo, tela vazia, boas-vindas e fundo discreto do ícone do perfil. **Nunca** atrás de texto ou na área de conversa.
  - **Fonte de display: Bricolage Grotesque** (Google Fonts, licença OFL, peso 700), só no logo "Paulooza" e em títulos grandes. A interface do dia a dia continua com a fonte do sistema.
  - **Regra de ouro**: a tela de trabalho é calma; o festival aparece nas bordas. É uma tela para olhar o dia inteiro.
- As telas de teste da etapa 1 (comparar identidades e fontes de display) continuam acessíveis só pelo menu **Desenvolvimento**.
- Tema **claro e escuro seguindo o sistema**.
- **Proibido**: emoji na interface; cara de "projeto feito por IA" (gradiente roxo, sombra pesada, card genérico).

## 4. Criar uma conversa: o "+" inteligente

1. **"+" no topo do perfil**: o Paulo escreve, sem escolher nada. **"+" ao lado de um projeto**: a conversa nasce direto naquela frente.
2. No "+" do perfil, pela primeira mensagem o app decide:
   - é de uma **frente que já existe** → vai para ela;
   - é uma **frente nova** → cria o projeto, nomeado pela mensagem (ex.: "Atualizar login Salesforce");
   - **ação rápida** → fica em Conversas.
3. Mostra uma linha discreta: "Coloquei em Atualizar login Salesforce · mudar".
4. O título é gerado sozinho; renomeia com dois cliques. A conversa pode ser arrastada para outro projeto.
5. Busca de pastas **só nas raízes do perfil**, nunca no computador inteiro.

## 5. Pastas de trabalho (worktrees)

- As **pastas** que um projeto usa são achadas conforme o trabalho, só nas raízes do perfil; pasta nova é criada na raiz.
- A regra vale **por pasta, no app inteiro**: a primeira conversa ou worker (de qualquer projeto) que mexe numa pasta **é dona da pasta original** até ser encerrada.
- Quem chegar depois na mesma pasta **ganha uma cópia isolada (worktree) automaticamente**, e o app avisa: "loja está ocupado pela conversa 'NE-1234'; criei uma cópia para esta".
- Quando a dona encerra, a pasta original fica livre.
- Como ficou (etapa 5): a cópia é uma `git worktree` numa branch nova `paulooza/<título>-<id>`, saindo do HEAD da pasta original, e mora na pasta do app (`<dados>/copias/<conversa>/<pasta>`), nunca dentro do repositório. O aviso aparece na conversa, logo depois da mensagem do Paulo; o topo mostra a pasta com a marca "cópia". Pasta que não é repositório git não tem como ganhar cópia: o app avisa e a conversa usa a mesma pasta. O Claude é avisado no prompt de sistema de que está numa cópia.

## 6. "Pronto, acabamos" (encerrar)

1. **Checa segurança**: mudanças não commitadas ou commits não enviados → avisa e pergunta antes de apagar.
2. **Escreve a memória**: o Claude resume o que foi feito, as decisões e os pendentes, e acrescenta com data ao `memoria.md` do projeto.
3. **Apaga a cópia isolada** (se houver) e a branch local já enviada.
4. **Arquiva** a conversa (somente leitura, em "Arquivadas").

- Toda conversa nova do projeto começa lendo o `memoria.md`.
- Arquivada pode ser "reaberta como conversa nova", já com a memória.
- O `memoria.md` mora **na pasta do app**, nunca dentro do repositório.
- Como ficou (etapa 5): botão "Pronto, acabamos" no topo da conversa (desligado enquanto o Claude trabalha). A segurança olha a cópia isolada: mudanças não commitadas e commits fora dos remotos. Com risco, o Paulo escolhe "Voltar e resolver", "Encerrar e manter a cópia" ou "Apagar mesmo assim"; commits não enviados nunca se perdem (a branch fica no repositório). A memória é pedida ao Claude numa cópia da sessão da conversa, sem ferramentas, com três partes (Feito, Decisões, Pendentes), e vai para `<dados>/memoria/<projeto>.md` com data e título. Se a memória falhar, nada é apagado. Conversas do projeto fixo "Conversas" não escrevem memória. A memória aparece nas configurações do projeto (só leitura) e entra no prompt de sistema de toda conversa nova do projeto (o fim do arquivo, se ficar grande).

## 7. Permissões do Claude

- Pedidos de permissão aparecem **como botões na conversa**: Permitir, Permitir sempre, Negar.
- Cada projeto escolhe um modo: **perguntar só o arriscado** / perguntar tudo / aceitar edições / liberar tudo.
- Padrão (nos dois perfis): **Perguntar só o arriscado** (decisão do Paulo, 05/12/2026). Projetos que estavam no antigo padrão "aceitar edições" passam para ele uma vez.
  - **Roda direto:** edições de arquivo dentro das pastas do projeto; leitura e busca (ls, cat, head, tail, grep, rg, find, wc, tree…); git de leitura (status, log, diff, show, branch, blame, fetch, merge-tree, merge-base); gh de leitura (pr view/list/diff/checks, issue view/list, `gh api` só GET ou graphql `query`); testes, lint e build locais (npm/pnpm/yarn test, run lint, run build, go test/vet, php artisan test, pytest…); ferramentas de leitura do Claude (Read, Glob, Grep, WebSearch, WebFetch).
  - **Sempre pergunta:** git push, commit, merge, rebase, reset, checkout; apagar arquivos (rm, git clean, find -delete); qualquer coisa fora das pastas do projeto; instalar pacotes; deploy; nuvem e banco (aws, gcloud, kubectl, terraform/tofu, psql, mysql); curl/wget que escrevem (POST/PUT/DELETE, upload, gravar arquivo); sudo; redirecionar saída para arquivo; MCPs e ferramentas desconhecidas.
  - Comandos compostos (`;`, `&&`, `|`, `for … do … done`) só rodam direto se **todas** as partes forem seguras. Na dúvida (`$(…)`, crases, aspas sem fechar), pergunta.
  - O classificador fica em `src/engine/permissions.ts`, com testes em `permissions.test.ts` (`npm test`).
- **Permitir sempre** fica guardado no projeto (não no repositório) e vale nas próximas conversas. A tela de configurações do projeto lista essas regras e deixa tirar cada uma. Regra de prefixo (ex.: `npm install:*`) só vale para comando simples, nunca para composto.
- Ajuste de 06/12/2026 (perguntava demais): ler e listar dentro das **pastas-raiz do perfil** (`~/projetos`, `~/trabalho`) roda direto, mesmo em outro projeto; editar, testar e buildar lá continuam perguntando. Também rodam direto: informações do Mac (`sw_vers`, `sysctl -n`, `command -v`), versão e ajuda de ferramentas conhecidas (`node -v`, `claude --help`), `brew` de leitura e `echo`/`printf` com `$VARIAVEL`.
- **Liberar tudo** continua disponível por projeto, para pastas de confiança.
- Comando longo no cartão de permissão fica recolhido em ~3 linhas com "ver tudo"; nada no cartão passa da largura da conversa.

## 7b. Modelo do Claude (07/12/2026)

- **Conversa:** um botão discreto ao lado de enviar mostra o modelo ("Opus 5.5") e abre a lista da conta do perfil: Padrão da conta, Opus, Sonnet, Fable e Haiku, com uma linha sobre cada um, e "Outros modelos" (anteriores) recolhido. A lista vem do próprio Claude Code (`supportedModels`), sem mandar mensagem; fica guardada por 1 hora. A troca vale na hora, até no meio de uma resposta, e fica guardada na conversa. Conversa nova começa no padrão da conta.
- **Workers:** o modelo é decidido ao abrir, nesta ordem: o que o Paulo pedir ("abre um worker com o Sonnet", parâmetro `modelo` do `abrir_worker`) > o do agente, se o `.md` dele definir > o da conversa principal. Depois, o mesmo botão na caixa do worker troca o modelo dele.

## 8. Limite de uso (opcional, por projeto)

- **Padrão: sem limite.** Tudo pode usar tudo.
- Opcionalmente, um projeto ganha uma regra: "rodar só até a conta chegar a X% do uso semanal" e/ou "Y% da janela de 5h".
- Ao atingir: a conversa **pausa**, mostra quando a janela renova e **retoma sozinha** na renovação. Botão "continuar mesmo assim".
- O uso é da **conta** (o Claude Code informa os percentuais de 5h e semanal); a regra serve para reservar cota aos projetos importantes.
- Como ficou (etapa 6): o motor lê o `/usage` do Claude Code (o mesmo da tela de uso, sem mandar mensagem) e guarda por 1 minuto. A regra fica nas configurações do projeto, com o uso atual da conta (barra com a marca do limite e quando renova). Confere antes de mandar cada mensagem (passou: a mensagem fica guardada) e, enquanto o Claude trabalha, a cada minuto e quando o Claude Code avisa que o uso mudou (passou: para o Claude no meio e pausa). Ao renovar, confere de novo e volta sozinha: manda as guardadas ou pede para continuar de onde parou. "Continuar mesmo assim" ignora o limite do projeto até a janela renovar. A pausa sobrevive a fechar o app. Conta sem limite de plano (ou leitura que falhou): o limite não pausa nada. O rodapé da lateral mostra o uso da conta do perfil, como no Orca ("Usado · 35% 4h 22m · 41% 1d 2h"), atualizado a cada minuto.

## 9. Ferramentas do Claude dentro do app

Cada conversa recebe ferramentas próprias do app, para que as coisas funcionem falando:

- criar e cancelar **lembretes**;
- **mover** e **renomear** a conversa;
- **encerrar** ("pronto, acabamos");
- ler e gravar a **memória do projeto**.

- Como ficou (etapa 7): um servidor MCP do próprio Paulooza em cada conversa (`mcp__paulooza__*`), sem pedir permissão: criar, listar e cancelar lembretes; renomear, listar projetos e mover; encerrar (o app encerra quando a resposta termina; com risco na cópia, o Claude pergunta antes); ler e gravar a memória (só em projeto de verdade). O prompt de sistema traz a data e hora de agora e os lembretes ativos.

Integrações externas (ex.: Alexa via Voice Monkey; previsão do tempo para o projeto Casa) entram como skills/MCPs do perfil.

## 10. Lembretes (v1)

- "Num horário" ou "a cada X minutos até tal hora".
- Na hora, o app acorda a conversa que criou o lembrete e executa o pedido.
- **Sem gatilhos por evento** (Slack, GitHub…): ficam para a v2.
- Como ficou (etapa 7): o Claude cria pelas ferramentas do app ("me lembra daqui a 20 min…", "a cada 30 min… até as 18h"; mínimo 5 minutos), em qualquer conversa. Os lembretes ativos aparecem acima da caixa de texto (com cancelar) e com um despertador na lateral. Na hora, a conversa recebe um aviso "Lembrete das 14h: …" e o pedido vai ao Claude. App fechado na hora: ao abrir, toca se atrasou até 12h (a repetição pula os horários perdidos). Pausada pelo limite: espera a pausa. Encerrada: os lembretes saem.

## 11. Persistência

- Fechar e abrir o app mantém tudo; qualquer conversa continua de onde parou (retomada da sessão do Claude Code).
- O app guarda: perfis, projetos, ordem da lateral, ligação conversa → sessão/pasta/perfil, lembretes, regras de uso e memórias.

## 12. Tecnologia e instalação

- **Electron + TypeScript + React**, com `@anthropic-ai/claude-agent-sdk`.
- Painel lateral direito: terminal e arquivos markdown em abas (seção 17b, item 2b). Sem navegador embutido.
- Terminal: xterm.js + node-pty.
- Como ficou (terminal, 07/12/2026): ⌘J abre e fecha o painel da direita com um shell de login de verdade na pasta da conversa ou do worker aberto (na cópia isolada, se houver; conversa ainda sem pasta usa a do projeto ou a raiz do perfil). O shell mora no motor (rota WebSocket `/terminal`), um por conversa: trocar de conversa troca de terminal, e voltar mostra o anterior com o que tinha na tela. Fecha no "Pronto, acabamos" e quando o motor fecha; se o shell sair, Enter abre outro. Roda com o `CLAUDE_CONFIG_DIR` do perfil, então o `claude` digitado ali usa a conta certa. Cores do tema claro/escuro, links clicáveis, largura ajustável arrastando a borda (fica guardada). Conversa arquivada não tem terminal.
- Como ficou (histórico, 09/12/2026): ⌘R, com o foco no terminal, manda `^R` ao shell e abre a busca no histórico (`bck-i-search` no zsh; repetir ⌘R vai ao resultado anterior). Quem trata é o `Terminal.tsx` (função pura `teclaParaShell`). Para o ⌘R chegar lá, o "Recarregar" do menu mudou para `Shift+⌘R` (antes ⌘R recarregava o app inteiro). Fora do terminal, ⌘R não faz nada. A busca e o arquivo de histórico são do próprio shell (zsh padrão, `~/.zsh_history`); se o zsh não gravar ao encerrar, o motor passa `HISTFILE` explícito no `env`. Sem tela própria de busca; Ctrl+R continua igual. Detalhes em `docs/specs/buscar-historico-terminal.md`.
- Instalação: `.app` gerado localmente em Aplicativos. **Sem assinatura da Apple, sem atualização automática.**
- Como ficou (06/12/2026): `npm run instalar` é o jeito único de atualizar. Gera o build numa pasta temporária, confere o bundle id `dev.paulo.paulooza` e a assinatura ad-hoc, e só fecha o app se nenhuma conversa estiver trabalhando (senão avisa e oferece agendar para quando ficar livre); troca o `/Applications/Paulooza.app` de uma vez e reabre. Dados, Keychain e notificações ficam como estavam. A versão vem da tag git (`vX.Y.Z`; sem tag, `dev-<hash>`) e aparece no canto inferior direito da janela e no "Sobre", com a data do build.
- Código em `~/projetos/paulooza`, com git.

## 13. Notificações

- Notificação **nativa do macOS** mesmo com o app em segundo plano ou minimizado.
- Disparam quando uma conversa ou agente passa a **esperar o Paulo** (respondeu, pediu permissão, travou, agente achou novidade) e quando um lembrete toca.
- Clicar na notificação abre a conversa certa.
- **Som só quando algo espera o Paulo** (permissão, pergunta, novidade importante de agente); o resto é silencioso.
- Como ficou (etapa 8): avisa pedido de permissão, resposta (som só se terminar em pergunta), erro ou conta desconectada, lembrete que tocou (com som) e pausa pelo limite (silenciosa). Título: a conversa; subtítulo: perfil e projeto. Não avisa a conversa aberta com o app em primeiro plano. O ícone no Dock mostra quantas conversas esperam o Paulo.

## 14. Workers e Painel (etapa 9)

### Workers
- Uma conversa pode **abrir workers em paralelo**, cada um com cópia isolada quando a pasta estiver ocupada (seção 5), podendo rodar como um agente nomeado (os agentes do Claude Code do perfil, ex.: Bill, Steve).
- Quando um worker termina, a conversa principal mostra um aviso e recebe um resumo curto junto com a próxima mensagem do Paulo (mudou em 08/12/2026, seção 17b item 2a: o chat não é mais acordado).
- O Paulo **pode conversar direto com o worker**. No topo, um **breadcrumb**: `conversa principal / título do worker | agente`. Clicar na conversa principal volta para ela.
- O que o Paulo diz ao worker também é repassado automaticamente à conversa principal.

### Painel
- **Todo projeto nasce com um Painel**, item fixo na lateral (ícone Lucide `layout-dashboard`), sempre na mesma posição. Sem contador nem bolinha.
- Abre no centro, no lugar da conversa.
- **Formato de quadro (como Jira/Trello)**: colunas (A fazer, Fazendo, Validação, Pronto; até 08/12/2026 eram Em andamento e Esperando você) com um card por tarefa ou worker. **O Paulo mexe nas tarefas direto pela tela, sem gastar modelo**: arrasta entre colunas, reordena dentro da coluna, cria, edita título/resumo e exclui. O Claude continua mexendo pelas ferramentas e vê o que o Paulo mudou. **Cards de worker não arrastam nem editam**: a coluna deles é decidida pelo app.
- **Estrutura nativa**, sempre igual, atualizada ao vivo, com "atualizado às HH:MM":
  - **Resumo**: chips de contagem (a fazer, em andamento, bloqueada, validação, pronta, testes que passaram/falharam).
  - **Quadro**: os cards nas colunas; cards de worker são **automáticos** (dados do próprio app): título, status, resumo, pasta e branch.
  - **Testes**: listas de casos com Passou/Falhou/Pendente e observação.
  - **Notas**: bloco livre.
- O Claude preenche Resumo, Testes e Notas por ferramentas do app; "Quem está trabalhando" nunca depende dele.

### Como ficou (etapa 9)
- O Claude abre workers falando (`abrir_worker`), com título, tarefa e agente opcional. Agentes: os `.md` de `.claude/agents` do projeto, da pasta do perfil e dos plugins dele (etapa 11; o `~/.claude/agents` só na conta do Mac). O worker roda nas pastas da conversa principal; como ela é a dona, ele ganha uma cópia isolada.
- Ao terminar cada resposta, o worker fica "Concluído" e o resultado volta para a conversa principal (aviso + mensagem para o Claude dela). O que o Paulo diz direto ao worker aparece na principal e vai junto com a próxima mensagem dela.
- "Pronto, acabamos" na principal encerra os workers junto (espera os que estão trabalhando; confere e apaga as cópias deles). Um worker não abre outros workers.
- Painel em quadro, ao vivo: cards de worker automáticos; tarefas, testes e notas pelas ferramentas `painel_tarefa`, `painel_testes` e `painel_notas`. O resumo é calculado pelo app.

### Como ficou (Painel editável, 08/12/2026)
- Tarefas arrastam entre colunas e reordenam dentro da coluna (dnd-kit, mesmo visual do Painel do Jira). Os workers ficam no topo da coluna, sem arrastar; clicar abre o worker.
- "+" no cabeçalho de cada coluna abre um card para título e resumo opcional; a tarefa nova entra no topo das tarefas da coluna. Enter cria, Esc cancela.
- Menu discreto no card (aparece ao passar o mouse): Editar, Mover para…, Excluir (com confirmação no próprio card).
- Rotas do motor: `POST /projetos/:id/painel/tarefas`, `PATCH` e `DELETE /projetos/:id/painel/tarefas/:tarefa`; todas avisam `painel.updated`, então as outras telas atualizam na hora. A tela já mostra o movimento antes da resposta e volta atrás se der erro.
- A ordem dentro da coluna passou a ser a do array salvo (painéis antigos são convertidos uma vez, pela hora da última mudança). Quando o Claude muda uma tarefa de coluna, ela vai para o fim da nova coluna; na mesma coluna, fica onde o Paulo deixou.
- `ver_painel` marca as tarefas em que o Paulo mexeu ("o Paulo mexeu às HH:MM") e lista as 10 últimas que ele excluiu.
- Capturas e verificação com o motor de verdade (sem conta do Claude): `npm run screenshots:painel`, em `docs/painel`.

## 15. Painel do Jira (perfil Trabalho, etapa 10)

- Visão própria com **os cards do Paulo**, agrupados por coluna.
- Mudar de coluna por menu ou arrastando; transição com **campos obrigatórios** abre um formulário curto.
- Botão **"abrir conversa sobre este card"**: cria a conversa já com o contexto do card.
- Acesso pelo **MCP oficial da Atlassian**: login OAuth uma vez no perfil Trabalho, sem token. O mesmo acesso serve ao painel, às conversas e aos agentes.

### Como ficou (etapa 10)
- "Conectar Jira" na tela do perfil Trabalho: OAuth com PKCE no navegador contra `mcp.atlassian.com` (registro dinâmico do Paulooza como cliente, retorno em `127.0.0.1:47615`). Cliente e tokens no Keychain (item "Paulooza · Jira (Atlassian MCP)"); o motor renova o token. Mostra site e usuário; "Desconectar" apaga do Keychain.
- Item **Jira** na lateral do Trabalho, acima dos projetos (ícone `square-kanban`). Cards atribuídos ao Paulo (abertos ou resolvidos nos últimos 7 dias), uma coluna por status na ordem do fluxo do NE, filtro por projeto salvo, atualiza a cada 3 minutos com a tela aberta.
- Mover por menu ou arrastando, sempre com formulário e confirmação: transições buscadas na hora, campos obrigatórios da tela e, no NE, os do validador do fluxo que o card ainda não tem; recusa do Jira volta ao formulário com a mensagem.
- "Abrir conversa": descrição, critérios de aceite e 5 comentários recentes na primeira mensagem; o "+" decide a frente pelo resumo, ou cria uma com a chave do card.
- Conversas e workers do Trabalho recebem o Jira como MCP local (`mcp__atlassian__*`, proxy do motor; o token não vai ao Claude Code). Leitura roda direto; escrever pede permissão.

### Campos ao mover, para qualquer transição (decidido em 09/12/2026)

Problema: no NE, as transições **não têm tela** (`hasScreen: false`, `fields` vazio na API). Quem exige campo é um **validador** do fluxo, e o Jira só conta o que falta **recusando** a mudança, com uma mensagem em texto. Hoje o app só sabe de antemão três transições (tabela `VALIDADORES_NE`, em `src/engine/jira-board.ts`), não preenche campo de **pessoa** (tipo `no-jira`: manda "preencher no Jira") e, na recusa, só mostra o campo se o Jira devolver o id dele. Exemplo real: **Revisão de Código → Enviado para HML** (transição `121`) exige **Aprovadores da PR** (`customfield_10228`, várias pessoas); o app manda para o Jira.

Objetivo: **ao mover um card pelo quadro, por menu ou arrastando, o formulário mostra o que aquela mudança precisa e deixa preencher ali mesmo.** Vale para qualquer transição, de qualquer projeto, sem depender de tabela escrita à mão.

- **De onde vêm os campos**, nesta ordem, sem repetir:
  1. **Tela da transição**, quando existe: os obrigatórios sempre; os opcionais ficam recolhidos em "Outros campos desta mudança".
  2. **Validadores conhecidos** (`VALIDADORES_NE`): continua como atalho, acrescentando `111` → Histórico de PRs (`customfield_10169`) e `121` → Aprovadores da PR (`customfield_10228`). Só pede o que o card ainda não tem.
  3. **Validadores aprendidos**: quando o Jira recusa, o motor lê a mensagem e casa os **nomes de campo** citados (entre aspas ou não, sem acento e sem caixa) com os nomes do card (`getJiraIssue` com `expand=names,editmeta`). Os campos achados entram no formulário na hora e o par **transição → campos** fica guardado em `estado.jira.validadores` (por site). Na próxima vez, o app já pede antes de tentar. Se nada casar, continua como hoje: mostra a mensagem e o link para o Jira.
- **O formulário** (`JiraView.tsx`, modal "Mover NE-xxxx") mostra o valor atual de cada campo quando o card já tem, para o Paulo ver o que está lá e completar. Obrigatório vazio bloqueia o botão com a lista do que falta (como já faz).
- **Tipos novos de campo** (`toField` / `fieldValues` / `FieldInput`):
  - **pessoa** e **pessoas** (`user` e `array` de `user`): caixa de busca por nome com `lookupJiraAccountId` (leitura, sem permissão), resultado em chips; só contas `atlassian` (ignora `customer` do Service Desk). Valor: `{ accountId }` ou lista. O Paulo aparece como atalho ("eu").
  - **caixas de seleção** (`array` de `option` com `allowedValues`): já cai em `opcoes`; conferir.
  - Continua `no-jira` só o que o app não sabe mesmo preencher (anexo, link de card e afins), e nunca bloqueia campo opcional.
- **Como grava**: hoje o app manda os campos de validador no corpo da transição. A skill `jira` do time diz que isso falha para campo fora da tela ("not on the appropriate screen") e manda editar antes. Conferir na implementação com um card de verdade; se o Jira recusar, o motor faz em dois passos: `editJiraIssue` com os campos de validador e só depois `transitionJiraIssue`, com os campos da tela no corpo. Se a edição passar e a transição falhar, o formulário avisa que os campos **já ficaram salvos no card** e mostra a recusa. Nada muda sem a confirmação do Paulo no botão "Mover no Jira".
- **Fora do escopo**: editar campo sem mover; preencher Aprovadores sozinho a partir do GitHub (ideia descartada em 09/12: fica a cargo do Paulo no formulário).

Arquivos: `src/engine/jira-board.ts` (campos, aprendizado pela mensagem, tipos pessoa), `src/engine/jira-service.ts` (editar + mover, `lookupJiraAccountId`), `src/engine/store.ts` (`StoredJira.validadores`), `src/engine/index.ts` (rotas `GET/POST /jira/cards/:key/transicoes` e nova `GET /jira/pessoas?q=`), `src/renderer/src/components/JiraView.tsx` (formulário, chips de pessoa, valores atuais). Testes em `src/engine/jira.test.ts` com o `jira-fake.ts`: validador aprendido pela recusa e lembrado na próxima; campo de pessoa vira `{ accountId }`; editar antes de mover; edição salva com transição recusada.

O que o Paulo testa: mover um card de **Revisão de Código** para **Enviado para HML** pelo quadro; o formulário deve pedir Aprovadores da PR, achar as pessoas pelo nome, gravar e mover. Depois, um card qualquer numa transição que o app não conhece: a primeira tentativa recusada ensina o campo; a segunda, em outro card, já pede antes.

## 16. Agentes automáticos (v2)

- Um **Agente** é uma conversa que roda sozinha: instruções + **intervalo configurável** (a cada X minutos ou num horário) + onde avisar.
- Exemplos: code review de PRs do time; novidades no Jira.
- Fica na categoria **"Agentes"** de cada perfil, com ícone próprio.
- Cada execução vira mensagem na conversa do agente; só incomoda (status "esperando você" + notificação) quando há novidade.
- Disparo **só por horário**, rodando 100% no Mac. Sem servidor, sem eventos em tempo real.
- Intervalo **mínimo de 5 minutos**.
- **Horário de silêncio** opcional por perfil (ex.: Trabalho à noite e no fim de semana): agentes rodam, mas guardam as novidades sem notificar.
- Email (Gmail etc.) fica para depois; foco primeiro no Jira.

### Como ficou (v1.2.0, 07/12/2026)
- Cada perfil tem o projeto fixo **Agentes**, sempre no topo da lateral (o "Conversas" continua no fim). O "+" dele abre o formulário: nome, o que fazer em cada execução, quando ("a cada X min", mínimo 5, ou "todo dia às HH:MM"; opcional "só dias úteis"), pasta opcional (dentro das raízes; sem pasta, pasta temporária), "rodar como" (Claude ou um agente nomeado do perfil) e modelo.
- Cada agente é uma conversa: o topo mostra a agenda e a próxima execução, com **Rodar agora**, **Pausar/Retomar** e editar (onde também se exclui). O Paulo pode conversar com o agente entre as execuções.
- Cada execução começa numa **sessão nova** do Claude Code e recebe a **memória do agente** (até 4000 caracteres, que ele mesmo atualiza com `guardar_memoria_agente`). Só incomoda quando o agente chama `avisar_paulo(resumo)`: a conversa fica "esperando você" e o Mac notifica com o resumo. Sem novidade, fica parada e a execução aparece recolhida numa linha ("Execução das 09:30 · sem novidade"). Erro também espera o Paulo.
- Se a anterior ainda está rodando, a vez é pulada. Execução perdida com o app fechado roda uma vez ao abrir. Permissões: as do projeto Agentes ("Perguntar só o arriscado" por padrão); pedido arriscado para a execução e notifica.
- **Horário de silêncio** na tela do perfil (ex.: 19:00 às 08:00 e o fim de semana): a novidade fica esperando na lateral, sem notificação.
- Regras de agenda e silêncio em `src/engine/agentes.ts` (testes em `agentes.test.ts`).

## 17. Configurações do Claude (etapa 11)

- Cada perfil tem a tela **"Claude"**, com abas **Skills, Agentes, MCPs e Instruções gerais** (CLAUDE.md global da conta).
- Cada item mostra **de onde vem**: Perfil, Pasta de projeto (`.claude/` do repositório) ou Plugin.
- **Adicionar**, de três jeitos: formulário simples; **"Criar com o Claude"** (botão principal: abre uma conversa); instalar de repositório git ou plugin.
- Ao salvar, escolhe o **destino**: Perfil, Projeto ou, com repositório do time no perfil, **Time** (o repositório de skills do time configurado no perfil, ex.: `acme/agent-skills`; commit e push só com confirmação do Paulo).
- **Excluir** vai para uma lixeira do app (restaura por 30 dias). Itens de plugin não se excluem um a um: desativa ou desinstala o plugin.

### Como ficou (etapa 11)
- Item **Claude** no topo da lateral de cada perfil: abas Skills (com os comandos), Agentes, MCPs e Instruções gerais (o `CLAUDE.md` do `CLAUDE_CONFIG_DIR` do perfil); filtro por origem (Perfil, Projeto, Plugin; os MCPs do app aparecem como Paulooza).
- **Importar do Claude Code deste Mac** (tudo ou item a item): skills, agentes, comandos, `CLAUDE.md`, MCPs (do usuário e os que valem numa pasta das raízes do perfil) e plugins. Só configuração: nunca login, `.credentials.json`, `.env`, chaves; segredos de MCP ficam em branco. Nunca escreve no `~/.claude`. Plugins e MCPs passam pelo próprio Claude Code com o `CLAUDE_CONFIG_DIR` do perfil; plugins sincronizados pela conta (ex.: os plugins da organização) já vêm sozinhos quando o perfil usa a mesma conta.
- **Adicionar**: "Criar com o Claude" (conversa em Conversas, rodando já na pasta de destino), formulário (skill, agente, comando, MCP) ou repositório git / `plugin@marketplace`.
- **Time**: cópia local própria do repositório de skills do time configurado no perfil (ex.: `acme/agent-skills`) na pasta do app; branch `paulooza/skill-…`, `skills/<nome>/SKILL.md`, entrada no `catalog.json` e commit local; a tela mostra o diff e o push só acontece com "Vi o diff e quero enviar" + "Enviar para o time" (sobe a branch para virar PR).
- **Excluir** vai para `<dados>/lixeira/<perfil>/` (30 dias). Plugins: ativar, desativar, desinstalar (os da conta só desativam).
- Workers procuram o agente no projeto, no perfil e nos plugins ativos do perfil; o `~/.claude` só entra quando o perfil usa a conta do Mac (perfil nessa conta: tela só leitura).

## 17b. Economia de tokens: o motor sempre ligado (v1.3, decidido em 08/12/2026)

Problema: toda ação passa por um modelo (atualizar um card = Opus lê o contexto, abre worker, outro modelo chama `painel_tarefa`), e os agentes abrem uma sessão do Claude Code a cada execução só para descobrir que não há novidade.

Princípio: **quem fica sempre ligado é o motor, não um modelo.** O motor reage a horários e eventos com código; um modelo só é acordado quando precisa de julgamento, com o contexto mínimo e o modelo mais barato que resolve. Nada de sessão de LLM permanente recebendo eventos.

Etapas (cada uma usável sozinha):

1. **Gasto**: o motor registra tokens e custo de toda chamada ao Claude (conversas, workers, execuções de agente, memória, "+" inteligente), e a tela do perfil mostra quem mais gasta (por tipo, por conversa/agente, por modelo; hoje, 7 e 30 dias). Base para todas as decisões seguintes.
   - Como ficou (08/12/2026): `src/engine/gasto.ts` (testes em `gasto.test.ts`). Cada `result` do Claude Code traz o `modelUsage` acumulado da chamada; o motor grava só a diferença para a leitura anterior (a primeira de uma sessão retomada compara com a última leitura guardada na conversa, `gastoVisto`) em `<dados>/gasto/AAAA-MM.jsonl`. Tipos: conversa, worker, agente, memória (a cópia da sessão no "Pronto, acabamos") e triagem ("+" inteligente e títulos). Tela do perfil, seção **Gasto de tokens**: Hoje / 7 dias / 30 dias, total estimado (preço de lista) com tokens e cache, e as listas Por tipo, Quem mais gastou e Por modelo. API `GET /perfis/:id/gasto?dias=N`. Captura: `npm run screenshots:gasto`.
3. **Agentes: checar → agir → pensar** (09/12/2026). Um agente pode ter uma **checagem** (hoje, `jira`: lista de status de revisão e de aprovado). Em cada horário o motor busca o quadro do Jira em código, guarda uma fotografia dos cards vigiados (`src/engine/checagem.ts`, testes em `checagem.test.ts`) e compara com a anterior. **Sem mudança, o Claude não roda**: a conversa recebe só o aviso "Checagem das HH:MM · sem mudança" (nenhum token). Card novo ou que mudou de status nos status vigiados acorda o agente, com a diferença e a lista no prompt para ele agir (comentar, mover card; mover continua pedindo permissão) e pensar. Só um card que saiu dos status vigiados não acorda. Jira fora do ar ou desconectado vira aviso de erro, sem Claude. "Rodar agora" sempre roda o Claude. A checagem entra na API (`checagem` no `POST /perfis/:id/agentes` e no `PATCH /agentes/:id`; `null` tira). **Falta**: campo na tela de edição do agente (hoje só pela API) e testar com o Jira real.
2. **Painel arrastável**: o Paulo passa a criar, editar e arrastar cards do Painel do projeto (muda a regra da seção 14: antes só o Claude mexia). Controle direto e sem gastar modelo.
2a. **Fluxo pelo Painel: o card é quem orquestra** (proposta do Paulo, 08/12/2026). Mover um card é de graça; quem gasta tokens é só o worker que faz o trabalho.

   | Momento | Hoje | Novo |
   |---|---|---|
   | Spec | o chat abre o worker e espera o resultado | o chat cria o card e abre o worker; o worker escreve a spec e move o card para **Validação** |
   | Revisão | o Paulo explica ao chat, que repassa ao worker | o Paulo edita o markdown direto (2b) e conversa direto com o worker do card |
   | Aprovação | "ok" no chat: um turno inteiro do orquestrador | arrastar o card para **Pronto**, sem modelo |
   | Tasks | um worker cria as tasks depois do "ok" | a spec tem uma seção de tasks; um script (ou o Haiku, se o texto não seguir o formato) vira cada task em card |
   | Execução | o chat abre um worker por task | arrastar o card para **Fazendo** abre o worker da task |

   - Card ligado a worker e a arquivo: cada card guarda o worker que trabalha nele e, se houver, o `.md` (a spec). Clicar no card abre o worker; o arquivo abre no editor (2b).
   - O worker recebe uma ferramenta para mover o próprio card (ex.: para Validação ao terminar).
   - Decidido com o Paulo (08/12/2026):
     - **Colunas**: A fazer, Fazendo, Validação, Pronto. "Esperando você" deixa de ser coluna: o card mostra o status do worker (permissão, pergunta).
     - **Etapas configuráveis por projeto**: uma lista em ordem (ex.: Spec, Tasks, Execução, QA), cada uma com agente, modelo e instrução curta. O card sabe em que etapa está; arrastar para Fazendo roda o agente da etapa; aprovar (Validação → Pronto) passa o card para a próxima etapa, se houver.
     - **Tasks**: seção `## Tasks` da spec, com uma lista `- [ ] T1 · título` e uma linha de detalhe embaixo. Um script transforma cada task em card; o Haiku só entra se o texto não seguir o formato.
     - **Fechar o worker junta o trabalho automaticamente** na base do card (`develop` ou `main`, conforme o tipo de tarefa; padrão por projeto). Merge local, sem push. Se houver conflito, não junta: o card volta para Validação marcado "conflito", e só aí o worker é chamado para resolver.
     - **Resumo no card em vez de memória**: ao terminar, o worker deixa uma ou duas linhas no card. O worker não escreve memória no `memoria.md`; o resumo do card é a memória dele.
     - **O chat não é acordado pelos workers**: o resultado não vira turno do orquestrador. Na próxima mensagem do Paulo, o chat recebe o estado do board e as novidades dos cards (resumos curtos), nunca o texto inteiro dos workers.
     - **Etapas padrão no Sonnet** (decisão do Paulo, 08/12/2026): Spec, Tasks, Execução e QA vêm com o modelo Sonnet, não com o da conversa principal. Projeto que ainda não configurou etapas também usa esse padrão. O Paulo troca por etapa nas Configurações do projeto.
   - Como ficou (08/12/2026):
     - **Colunas**: A fazer, Fazendo, Validação, Pronto. Painéis antigos são convertidos uma vez ao abrir (Em andamento → Fazendo, Esperando você → Validação). `painel_tarefa` aceita os nomes antigos como sinônimos. Regras em `src/engine/painel.ts` e `src/engine/painel-fluxo.ts` (testes em `painel-fluxo.test.ts`).
     - **Configurações do projeto**: seção "Etapas do Painel" (nome, agente dos agentes do perfil, modelo da lista do seletor, instrução curta; subir/descer/tirar; até 8) e "Branch base" (padrão `main`). Cada card pode trocar a base no Editar.
     - **Card**: mostra a etapa, o worker ligado (status e agente; clicar no card abre o worker), a branch base, o botão "Abrir arquivo" (só dispara `paulooza:abrir-arquivo` com `{ caminho, conversationId }`; o editor da direita escuta) e a marca "conflito". O menu do card troca a etapa ou tira a etapa ("tarefa simples").
     - **Fazendo abre o worker**: card com etapa que entra em Fazendo (pela tela ou por `painel_tarefa`) abre um worker com o agente, o modelo e a instrução da etapa, mais título, resumo e arquivo do card. O worker roda sempre numa cópia isolada saindo da branch base (num repositório). Se o card volta para Fazendo na mesma etapa, o mesmo worker continua.
     - **Ferramenta `meu_card`** (só nos workers de card): resumo (1–2 linhas), arquivo `.md` (na pasta do worker) e coluna (nunca Pronto). O prompt pede para ligar o arquivo, deixar o resumo e mover para Validação. Se o worker terminar sem mover, o app move para Validação e usa a última resposta, em uma linha, como resumo. `gravar_memoria` é recusado nesses workers.
     - **Aprovar** (→ Pronto, pela tela ou pela ferramenta): junta a branch do worker na base (commit do que ficou solto, merge `--no-ff` local, sem push; se a base não estiver aberta em nenhuma pasta, o merge roda numa worktree temporária), apaga a cópia e a branch juntada e arquiva o worker sem memória. Depois, o card vai para a próxima etapa em A fazer ou, na última, fica em Pronto. **Conflito**: `merge --abort`, a cópia fica, o card volta para Validação com "conflito" e o worker recebe o aviso para resolver. Fechar o worker pela tela ("Fechar worker") faz o mesmo merge; se o merge não roda (ex.: a base não existe), o Paulo escolhe manter ou apagar a cópia.
     - **Tasks viram cards**: ao aprovar um card com arquivo que tem `## Tasks` no formato `- [ ] T1 · título` + linha de detalhe indentada, cada task aberta vira um card (título `T1 · título`, detalhe no resumo, mesmo arquivo e base) na etapa seguinte, pulando a etapa "Tasks" se ela vier logo depois. Não duplica (cada card guarda a origem `card#T1`). Cada card de task guarda também o **assunto** (título do card da spec que o gerou, mesmo que ela seja excluída depois): aparece no card do quadro, no `ver_painel`, no resumo do Painel da conversa principal e no pedido ao worker, para distinguir `T1`, `T2`… de specs diferentes (09/12/2026). Seção fora do formato: o Haiku extrai em segundo plano.
     - **O chat não é acordado**: `workerDone` não manda mais o resultado para o Claude da conversa principal (vale também para os workers de `abrir_worker`). A conversa principal só mostra o aviso "Worker X terminou"; o Painel guarda uma novidade curta (as 30 últimas). Na próxima mensagem do Paulo, o prompt recebe o estado do quadro e as novidades desde a última vez, só se o Painel mudou (até 40 cards, resumos cortados em 140 caracteres).
     - **Lateral**: os workers dos cards pertencem ao Painel, não a uma conversa: aparecem recuados embaixo do item Painel do projeto (como os workers embaixo da conversa) e somem de lá quando arquivados (vão para Arquivadas). Clicar abre a conversa com o worker; o topo mostra "projeto · Painel · etapa X".
     - Captura e verificação com o motor de verdade, sem gastar cota (a conta da pasta de dados não está conectada, então o worker nasce ligado ao card e para no aviso de conta): `npm run screenshots:fluxo`, em `docs/fluxo`. Confere colunas, etapas, worker ligado e cópia saindo da `develop`, o evento de abrir arquivo, o merge na base, as tasks virando cards sem duplicar e a passagem de etapa.
     - Decidido no worker, **confirmar com o Paulo**:
       - Card criado pela tela nasce na primeira etapa; card criado pelo Claude (`painel_tarefa`) só tem etapa se ela for passada. Card sem etapa arrastado para Fazendo entra na etapa de Execução (ou na primeira, se o projeto não tiver uma com esse nome) e abre o worker (ajuste de 09/12/2026: o Paulo arrastou um card sem etapa e nada aconteceu).
       - Spec que virou cards de task fica em Pronto (não passa para a etapa Tasks).
       - O merge é `--no-ff`, com commit automático do que o worker deixou sem commit, mensagem `card: <título>`.
       - O resumo do Painel só vai junto com a mensagem do Paulo se algo mudou no Painel desde a última vez.
       - O worker do card sempre ganha cópia isolada (mesmo com a pasta livre), para o merge na base ter uma branch própria.
       - Ligar um arquivo pela tela ainda não tem botão: a rota aceita `arquivo` no `PATCH` da tarefa (para o editor da direita usar).
2b. **Editor de markdown no painel da direita** (pedido de 08/12/2026), ao lado do terminal: abrir, ver formatado e editar um `.md` da conversa (spec, design, tasks, memória), para o Paulo ajustar e aprovar coisas pequenas direto no arquivo em vez de pedir ao Claude.
   - Como ficou (08/12/2026): o painel da direita (⌘J) virou abas: **Terminal** primeiro e um arquivo por aba (`components/RightPanel.tsx`, `MarkdownEditor.tsx`). As abas ficam montadas: trocar não perde o shell nem a edição. Cada arquivo tem **Ver** (formatado, como no chat; duplo clique vai para Editar) e **Editar** (texto puro, Tab vira dois espaços), **Salvar** e ⌘S; aba com mudança não salva mostra um ponto e pergunta antes de fechar.
   - Abre por: `docs/spec.md` escrito como código ou link no chat; link de um `.md` para outro; o "+" das abas, que lista os markdown da pasta da conversa (raiz e `docs/` primeiro) ou aceita um caminho; e o evento `paulooza:abrir-arquivo` (usado pelo card do Painel).
   - Marcar uma tarefa `- [ ]` na leitura grava na hora (aprovar task sem modelo).
   - Um worker pode estar escrevendo no mesmo arquivo: sem mudança local, a tela acompanha o disco (confere a cada 3 s); com mudança local, avisa "O arquivo mudou no disco" com **Usar a do disco** ou **Manter a minha**. Salvar confere a versão (409 se alguém mexeu).
   - Segurança no motor (`src/engine/arquivos.ts`, testes em `arquivos.test.ts`): só `.md`, `.markdown`, `.mdx` e `.txt`, até 2 MB, e só dentro das raízes do perfil, das pastas da conversa (inclusive a cópia isolada) e da memória do app; link simbólico para fora é recusado. Rotas `GET /conversas/:id/markdown`, `GET` e `PUT /arquivo`. Captura: `npm run screenshots:editor`.
3. **Agentes em etapas: checar → agir → pensar.** O Agente (seção 16) ganha um "checar" sem modelo (busca no Jira pelo proxy do motor, `gh`, comando): compara com o que já viu e, sem nada novo, termina sem gastar tokens. "Agir" sem modelo: avisar o Paulo, mover card. "Pensar" é opcional e recebe só o que mudou, num modelo barato. Prioridade do Paulo: **cards novos esperando code review**, **meus cards em code review que foram aprovados** e **mover/atualizar cards no Jira**.
4. **Painel automático e comandos rápidos**: o app move cards a partir de fatos (worker começou/terminou, commit, testes, PR aberto, status no Jira) e a caixa de texto aceita comandos que o motor executa sem modelo.
   - Como ficou (09/12/2026): comandos `/painel`, `/card`, `/mover`, `/aprovar`, `/nota` e `/ajuda` na caixa de texto de qualquer conversa do projeto, executados pelo motor sem modelo (`src/engine/painel-eventos.ts`); worker de card que volta a trabalhar puxa o card para Fazendo, commits e PR aberto (`gh`) entram no resumo do card e PR leva Fazendo → Validação. Fica para depois: testes e status do Jira como fatos. Ver `docs/comandos`.
5. **Triagem na entrada e dieta de contexto**: o "+" (já no Haiku) decide também entre comando mecânico, tarefa simples (direto num modelo barato) e trabalho de verdade (conversa); workers e agentes recebem prompt, MCPs e memória enxutos; memória do "Pronto, acabamos" num modelo barato.

## 18. Arquitetura: motor + telas

- O "motor" (conversas, workers, painel, lembretes, limites) roda como **serviço local no Mac** com uma API (HTTP + WebSocket).
- A tela do desktop conversa com o motor **por essa API**, a mesma que o celular vai usar.

## 19. Celular (v3)

- O Claude Code continua rodando **no Mac**; o celular é uma tela remota que se conecta por rede privada (ex.: Tailscale), sem expor nada na internet. Mac desligado → mostra o último estado e avisa que está offline.
- Formato: **PWA** instalável na tela inicial, com notificações. Sem loja de apps.
- Faz: acompanhar status e painéis, notificações, **responder conversas e aprovar permissões**, criar conversas, lembretes. Objetivo: tomar pequenas decisões e tirar dúvidas dos projetos de longe.
- Não faz: terminal, telas de configuração.
- Tem que ser bem melhor que o app de celular do Orca.

## 20. Voz

- **Microfone em toda conversa** (v1, etapa 12): fala → transcrição **local** (Whisper no Mac, privada, grátis) → mensagem.
- **Modo voz** (v2): liga em qualquer conversa; o app percebe quando o Paulo terminou de falar e o Claude **responde falando**. Não é um item novo na lateral.
  - Fala só um **resumo curto e natural**; **nunca lê código**, caminhos ou tabelas.
  - A resposta completa **também fica escrita** no chat, como sempre.
- **Serviço de voz: em aberto** (ver "Em aberto"). As vozes do macOS liberadas para apps são ruins, e as vozes da Siri (ex.: "Voz 2") não ficam disponíveis para outros programas (testado em 05/12/2026, macOS 26.5). Opções: Google Cloud (vozes neurais pt-BR), ElevenLabs, OpenAI.
- **Notificações por voz** (v2): cada perfil escolhe o canal padrão: silencioso, voz no app (Mac; celular na v3) ou Alexa.
  - Cada lembrete ou agente pode **sobrescrever o destino**, inclusive **qual Echo** (ex.: "hora de acordar" → Echo do quarto). Vários dispositivos Alexa via Voice Monkey.
  - Horário de silêncio vale também para voz (exceto o que o Paulo marcar como despertador).

## 21. Fora da v1

- Gatilhos por evento (Slack, GitHub, Linear, webhooks).
- Navegador embutido (o Paulo não quer).
- Conectores próprios (as integrações vêm por MCP do Claude Code).
- Outros agentes além do Claude Code.
- Mais de dois perfis (o modelo permite; a v1 nasce pensada em dois).

## 22. Etapas de construção

Cada etapa é usável sozinha; o Paulo testa antes da próxima.

1. Esqueleto: janela, lateral estilo Discord, tema do sistema.
2. Conversa com o Claude Code: tela de chat, **anexos (PDF, foto, arquivo)**, permissões em botões, status, retomada.
3. Perfis com contas separadas e pastas-raiz.
4. "+" inteligente.
5. Cópia isolada automática + "Pronto, acabamos" com memória.
6. Limite de uso por projeto.
7. Lembretes + ferramentas do Claude no app.
8. Notificações nativas do macOS em tudo.
9. Workers e Painel do projeto.
10. Painel do Jira.
11. Configurações do Claude (skills, agentes, MCPs, instruções).
12. Microfone nas conversas (transcrição local).

v2: Agentes automáticos; modo voz; notificações por voz (app e Alexa).

v3: App de celular (PWA), com voz.

## 23. Em aberto

- ~~Nome do app~~: **Paulooza** (decidido em 05/12/2026, inspirado no Lollapalooza).
- Serviço de voz padrão (Google, ElevenLabs ou OpenAI): decidir antes da v2.
