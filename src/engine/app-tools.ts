// Ferramentas do app para o Claude (SPEC seção 9): cada conversa recebe um servidor MCP do
// próprio Paulooza (no mesmo processo), para as coisas funcionarem falando:
//   lembretes (criar, listar, cancelar), renomear e mover a conversa, encerrar
//   ("pronto, acabamos") e ler/gravar a memória do projeto.
// Rodam sem pedir permissão (são do app e só mexem no app).

/** Nome do servidor: as ferramentas aparecem como mcp__paulooza__<nome>. */
export const APP_SERVER = 'paulooza'
export const APP_TOOL_PREFIX = `mcp__${APP_SERVER}__`

/** O que as ferramentas podem fazer, sempre na conversa que as chamou. */
export interface AppActions {
  criarLembrete(input: { pedido: string; quando?: string; em_minutos?: number; a_cada_minutos?: number; ate?: string }): string
  listarLembretes(): string
  cancelarLembrete(id: string): string
  renomear(titulo: string): string
  listarProjetos(): string
  mover(projeto: string): string
  encerrar(escolha?: 'apagar' | 'manter'): string
  lerMemoria(): string
  gravarMemoria(texto: string): string
  // Workers (SPEC seção 14)
  abrirWorker(input: { titulo: string; tarefa: string; agente?: string; modelo?: string }): Promise<string>
  listarWorkers(): string
  mandarParaWorker(worker: string, mensagem: string): Promise<string>
  listarAgentes(): string
  // Painel (SPEC seção 14)
  painelTarefa(input: { id?: string; titulo?: string; coluna: string; resumo?: string; etapa?: string; arquivo?: string }): Promise<string>
  painelRemoverTarefa(id: string): string
  painelTestes(casos: { caso: string; status: 'passou' | 'falhou' | 'pendente'; obs?: string }[]): string
  painelNotas(texto: string): string
  verPainel(): string
  /** Só nos workers de card do Painel (SPEC 17b, 2a): o worker cuida do próprio card. */
  meuCard?(input: { coluna?: string; resumo?: string; arquivo?: string }): string
  /** Só nas conversas de agente automático (SPEC seção 16). */
  agente?: {
    avisarPaulo(resumo: string): string
    guardarMemoria(texto: string): string
  }
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] })
const fail = (e: unknown): ToolResult => ({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true })
const safe = async (fn: () => string | Promise<string>): Promise<ToolResult> => {
  try {
    return ok(await fn())
  } catch (e) {
    return fail(e)
  }
}

const INSTRUCTIONS = `Ferramentas do Paulooza (o app do Paulo) para esta conversa. Use quando o Paulo pedir com palavras:
- "me lembra…", "daqui a 20 min confere…", "a cada 30 min olha… até as 18h": criar_lembrete. Na hora, o app acorda ESTA conversa e te manda o pedido; então escreva o pedido como uma instrução para você mesmo executar (ex.: "Conferir se o deploy terminou e avisar o Paulo").
- "muda o nome desta conversa": renomear_conversa. "leva para o projeto X": mover_conversa.
- "pronto, acabamos" / "pode encerrar": encerrar_conversa (o app escreve a memória, apaga a cópia isolada e arquiva quando esta resposta terminar).
- "anota na memória do projeto…": gravar_memoria. Para consultar o que ficou de conversas anteriores: ler_memoria.
- Painel do projeto (quadro com colunas A fazer / Fazendo / Validação / Pronto): o card é quem orquestra. Cada card pode ter uma etapa do projeto (ex.: Spec, Tasks, Execução, QA; cada uma com agente, modelo e instrução). Card com etapa que vai para Fazendo abre sozinho o worker da etapa, ligado ao card; o worker deixa um resumo no card e o move para Validação; o Paulo aprova arrastando para Pronto (o trabalho é juntado na branch base e o card passa para a próxima etapa; as tasks da spec viram cards). Para começar um trabalho pelo fluxo: painel_tarefa com etapa e coluna Fazendo. O Paulo também cria, edita, arrasta e exclui pela tela; ver_painel mostra o que ele mudou. Registre testes com painel_testes e decisões/avisos curtos com painel_notas.
- Você não é acordada quando um worker termina: junto com a próxima mensagem do Paulo chega o estado do Painel e as novidades dos cards (resumos curtos). Use ver_painel ou listar_workers só se precisar de mais.
- Trabalho em paralelo fora do fluxo ("abre um worker para o backend", "pede pro Bill implementar"): abrir_worker. Cada worker é uma conversa própria, numa cópia isolada da pasta se ela estiver ocupada, e pode rodar como um agente nomeado (listar_agentes) e com outro modelo ("abre um worker com o Sonnet"). Para mandar algo a um worker: mandar_para_worker. Os cards desses workers são automáticos: não crie tarefa para eles.`

/** Monta o servidor MCP do app para uma conversa. */
export async function createAppServer(actions: AppActions): Promise<unknown> {
  const { createSdkMcpServer, tool } = await import('@anthropic-ai/claude-agent-sdk')
  const { z } = await import('zod')
  return createSdkMcpServer({
    name: APP_SERVER,
    version: '1.0.0',
    instructions: INSTRUCTIONS,
    tools: [
      ...(actions.meuCard
        ? [
            tool(
              'meu_card',
              'Worker de card do Painel: mexe no seu próprio card. Ao criar o .md principal da etapa, ligue-o (arquivo). Ao terminar, deixe um resumo de 1 ou 2 linhas (o que foi feito e o que falta) e mova para Validação. Só o Paulo move para Pronto.',
              {
                coluna: z.string().optional().describe('A fazer, Fazendo ou Validação.'),
                resumo: z.string().optional().describe('Uma ou duas linhas: o que foi feito e o que ficou pendente. É a memória do trabalho.'),
                arquivo: z.string().optional().describe('Caminho do arquivo .md que você criou (na sua pasta de trabalho).')
              },
              async (a) => safe(() => actions.meuCard!(a))
            )
          ]
        : []),
      ...(actions.agente
        ? [
            tool(
              'avisar_paulo',
              'Agente automático: avisa o Paulo de uma novidade (a conversa passa a esperar por ele e o Mac notifica). Só chame se houver algo que ele precisa saber; sem novidade, não chame.',
              { resumo: z.string().describe('A novidade em uma ou duas frases, direto ao ponto (vai na notificação).') },
              async (a) => safe(() => actions.agente!.avisarPaulo(a.resumo))
            ),
            tool(
              'guardar_memoria_agente',
              'Agente automático: substitui a sua memória entre execuções (o que já viu, para não avisar de novo; estado que precisa lembrar). Curta: até 4000 caracteres.',
              { texto: z.string() },
              async (a) => safe(() => actions.agente!.guardarMemoria(a.texto))
            )
          ]
        : []),
      tool(
        'criar_lembrete',
        'Cria um lembrete nesta conversa. Na hora, o Paulooza acorda esta conversa e te manda o pedido para você executar. ' +
          'Diga quando com "quando" (data e hora ISO 8601 com fuso, ex.: 2026-12-06T18:00:00-03:00) ou "em_minutos". ' +
          'Para repetir, "a_cada_minutos" (5 ou mais) e, opcionalmente, "ate" (ISO 8601).',
        {
          pedido: z.string().describe('O que fazer na hora, como instrução para você mesmo (ex.: "Ver a previsão do tempo de amanhã e me dizer se leva guarda-chuva").'),
          quando: z.string().optional().describe('Data e hora do (primeiro) disparo, ISO 8601 com fuso.'),
          em_minutos: z.number().optional().describe('Daqui a quantos minutos (no lugar de "quando").'),
          a_cada_minutos: z.number().optional().describe('Repetir a cada X minutos (5 ou mais).'),
          ate: z.string().optional().describe('Repetir até esta data e hora (ISO 8601). Só com a_cada_minutos.')
        },
        async (a) => safe(() => actions.criarLembrete(a))
      ),
      tool('listar_lembretes', 'Lista os lembretes ativos desta conversa, com o id de cada um.', {}, async () => safe(() => actions.listarLembretes())),
      tool(
        'cancelar_lembrete',
        'Cancela um lembrete desta conversa (use o id de listar_lembretes).',
        { id: z.string() },
        async (a) => safe(() => actions.cancelarLembrete(a.id))
      ),
      tool(
        'renomear_conversa',
        'Muda o título desta conversa na lateral do app.',
        { titulo: z.string().describe('Título curto, em português.') },
        async (a) => safe(() => actions.renomear(a.titulo))
      ),
      tool('listar_projetos', 'Lista os projetos do perfil desta conversa (para mover_conversa).', {}, async () => safe(() => actions.listarProjetos())),
      tool(
        'mover_conversa',
        'Leva esta conversa para outro projeto do mesmo perfil (pelo nome, como em listar_projetos). A pasta e a sessão não mudam.',
        { projeto: z.string() },
        async (a) => safe(() => actions.mover(a.projeto))
      ),
      tool(
        'encerrar_conversa',
        '"Pronto, acabamos": quando esta resposta terminar, o app escreve a memória do projeto, apaga a cópia isolada e arquiva a conversa. ' +
          'Se a cópia tiver trabalho que se perderia, devolve os riscos sem encerrar: pergunte ao Paulo e chame de novo com escolha "apagar" (apaga mesmo assim) ou "manter" (encerra e deixa a cópia).',
        { escolha: z.enum(['apagar', 'manter']).optional() },
        async (a) => safe(() => actions.encerrar(a.escolha))
      ),
      tool('ler_memoria', 'Lê a memória do projeto (o que as conversas anteriores fizeram, decidiram e deixaram pendente).', {}, async () =>
        safe(() => actions.lerMemoria())
      ),
      tool(
        'abrir_worker',
        'Abre um worker: uma conversa em paralelo, aberta por esta, que trabalha numa tarefa e devolve o resultado sozinho aqui. ' +
          'Fica nas mesmas pastas desta conversa (numa cópia isolada, com branch própria, se a pasta estiver ocupada). Opcional: rodar como um agente nomeado (veja listar_agentes).',
        {
          titulo: z.string().describe('Título curto do worker (aparece na lateral), ex.: "backend do login".'),
          tarefa: z.string().describe('A tarefa completa, com o contexto que o worker precisa (ele não vê esta conversa).'),
          agente: z.string().optional().describe('Nome de um agente (ex.: bill). Sem agente: o Claude normal.'),
          modelo: z
            .string()
            .optional()
            .describe('Modelo do worker, só se o Paulo pedir (ex.: "sonnet", "haiku", "opus", "fable"). Sem modelo: o do agente, se ele definir; senão, o desta conversa.')
        },
        async (a) => safe(() => actions.abrirWorker(a))
      ),
      tool('listar_workers', 'Lista os workers desta conversa: status, agente, pasta/branch e o último resultado.', {}, async () =>
        safe(() => actions.listarWorkers())
      ),
      tool(
        'mandar_para_worker',
        'Manda uma mensagem a um worker desta conversa (pelo id ou pelo título). A resposta dele volta sozinha aqui quando ele terminar.',
        { worker: z.string(), mensagem: z.string() },
        async (a) => safe(() => actions.mandarParaWorker(a.worker, a.mensagem))
      ),
      tool('listar_agentes', 'Lista os agentes nomeados disponíveis para os workers (nome e descrição).', {}, async () =>
        safe(() => actions.listarAgentes())
      ),
      tool(
        'painel_tarefa',
        'Cria ou move uma tarefa no Painel do projeto. Sem id: cria (precisa de titulo). Com id: atualiza a coluna, o título, o resumo ou a etapa. ' +
          'Card com etapa movido para Fazendo abre o worker da etapa (gasta tokens); movido para Pronto é aprovado (junta o trabalho e passa para a próxima etapa). Sem etapa: tarefa simples, nada é disparado.',
        {
          id: z.string().optional(),
          titulo: z.string().optional(),
          coluna: z.string().describe('A fazer, Fazendo, Validação ou Pronto (os nomes antigos Em andamento e Esperando você também valem).'),
          resumo: z.string().optional().describe('Uma linha sobre o estado da tarefa.'),
          etapa: z.string().optional().describe('Etapa do fluxo do projeto (ex.: Spec, Execução; veja ver_painel). Só quando a tarefa for pelo fluxo.'),
          arquivo: z.string().optional().describe('Caminho completo de um .md (dentro das pastas do perfil) a ligar ao card; vazio desliga. Ao aprovar um card de Tasks, as tasks desse arquivo viram cards.')
        },
        async (a) => safe(() => actions.painelTarefa(a))
      ),
      tool('painel_remover_tarefa', 'Tira uma tarefa do Painel (pelo id).', { id: z.string() }, async (a) => safe(() => actions.painelRemoverTarefa(a.id))),
      tool(
        'painel_testes',
        'Registra a lista de testes do projeto no Painel (substitui a lista inteira).',
        {
          casos: z.array(
            z.object({ caso: z.string(), status: z.enum(['passou', 'falhou', 'pendente']), obs: z.string().optional() })
          )
        },
        async (a) => safe(() => actions.painelTestes(a.casos))
      ),
      tool('painel_notas', 'Substitui as Notas do Painel (texto curto: decisões, avisos, links).', { texto: z.string() }, async (a) =>
        safe(() => actions.painelNotas(a.texto))
      ),
      tool('ver_painel', 'Mostra o Painel do projeto como está agora (tarefas com id, workers, testes e notas).', {}, async () =>
        safe(() => actions.verPainel())
      ),
      tool(
        'gravar_memoria',
        'Acrescenta uma anotação à memória do projeto (vale para as próximas conversas). Use só quando o Paulo pedir para anotar ou guardar algo.',
        { texto: z.string().describe('A anotação, em markdown curto.') },
        async (a) => safe(() => actions.gravarMemoria(a.texto))
      )
    ]
  })
}

/** Linha de resumo das ferramentas do app na conversa. */
export function summarizeAppTool(tool: string, input: Record<string, unknown>): string | undefined {
  const s = (v: unknown): string => (typeof v === 'string' ? v : '')
  switch (tool) {
    case 'criar_lembrete':
      return `Criou um lembrete: ${s(input.pedido).slice(0, 80)}`
    case 'listar_lembretes':
      return 'Olhou os lembretes'
    case 'cancelar_lembrete':
      return 'Cancelou um lembrete'
    case 'renomear_conversa':
      return `Renomeou a conversa para "${s(input.titulo).slice(0, 60)}"`
    case 'listar_projetos':
      return 'Olhou os projetos'
    case 'mover_conversa':
      return `Levou a conversa para ${s(input.projeto).slice(0, 60)}`
    case 'encerrar_conversa':
      return 'Pediu para encerrar a conversa'
    case 'ler_memoria':
      return 'Leu a memória do projeto'
    case 'gravar_memoria':
      return 'Anotou na memória do projeto'
    case 'abrir_worker':
      return `Abriu o worker "${s(input.titulo).slice(0, 60)}"${s(input.agente) ? ` (${s(input.agente)})` : ''}`
    case 'listar_workers':
      return 'Olhou os workers'
    case 'mandar_para_worker':
      return `Mandou uma mensagem ao worker ${s(input.worker).slice(0, 40)}`
    case 'listar_agentes':
      return 'Olhou os agentes'
    case 'painel_tarefa':
      return `Atualizou o Painel: ${s(input.titulo) || 'tarefa'} → ${s(input.coluna)}`
    case 'painel_remover_tarefa':
      return 'Tirou uma tarefa do Painel'
    case 'painel_testes':
      return 'Registrou os testes no Painel'
    case 'painel_notas':
      return 'Atualizou as notas do Painel'
    case 'ver_painel':
      return 'Olhou o Painel'
    case 'meu_card':
      return `Atualizou o card${s(input.coluna) ? ` → ${s(input.coluna)}` : ''}${s(input.resumo) ? `: ${s(input.resumo).slice(0, 70)}` : ''}`
    case 'avisar_paulo':
      return `Avisou o Paulo: ${s(input.resumo).slice(0, 80)}`
    case 'guardar_memoria_agente':
      return 'Atualizou a memória do agente'
    default:
      return undefined
  }
}
