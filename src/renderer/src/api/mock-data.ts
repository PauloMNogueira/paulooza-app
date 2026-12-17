// Dados de exemplo fixos da etapa 1. Nada aqui fala com o Claude Code ainda.
import type { Message, Painel, Profile, Project } from './types'

type MockProject = Omit<Project, 'pastas'> & { pastas?: string[] }
type MockProfile = Omit<Profile, 'roots' | 'instructions' | 'account' | 'projects'> & { root: string; projects: MockProject[] }

const RAW_PROFILES: MockProfile[] = [
  {
    id: 'trabalho',
    name: 'Trabalho',
    initial: 'T',
    root: '~/trabalho',
    projects: [
      {
        id: 'salesforce',
        name: 'Atualizar login Salesforce',
        conversations: [
          { id: 'customer', title: 'ajuste no customer', status: 'parado', pasta: 'customer' },
          {
            id: 'tela-login',
            title: 'tela de login',
            status: 'trabalhando',
            pasta: 'app-loja',
            workers: [
              {
                id: 'tela-login-app',
                title: 'tela de login · app',
                agent: 'Bill',
                status: 'trabalhando',
                resumo: 'Trocando o fluxo OAuth do app para o novo endpoint do Salesforce.',
                pasta: 'app-loja (cópia isolada)',
                branch: 'feat/ABC-13369-login-app'
              },
              {
                id: 'tela-login-backend',
                title: 'tela de login · backend',
                agent: 'Steve',
                status: 'concluido',
                resumo: 'Validou a troca de token no customer; 12 testes passaram.',
                pasta: 'customer',
                branch: 'feat/ABC-13369-backend'
              }
            ]
          },
          { id: 'sf-review', title: 'review PR 87', status: 'esperando', pendentes: 2, pasta: 'loja' }
        ],
        archived: [
          { id: 'sf-old-1', title: 'mapear telas antigas', status: 'parado' },
          { id: 'sf-old-2', title: 'conversa com o time de CRM', status: 'parado' }
        ]
      },
      {
        id: 'pix',
        name: 'Retry do PIX',
        conversations: [
          { id: 'ne-1234', title: 'ABC-1234 retry PIX', status: 'esperando', pendentes: 1, pasta: 'loja' },
          { id: 'pix-logs', title: 'logs da Lambda de retorno', status: 'pausado', voltaAs: '14h', pasta: 'loja' }
        ],
        archived: [{ id: 'pix-old', title: 'primeira investigação', status: 'parado' }]
      },
      {
        id: 'backoffice',
        name: 'Bug login backoffice',
        conversations: [{ id: 'bug-login', title: 'bug login', status: 'parado', pasta: 'backoffice-api' }],
        archived: []
      },
      {
        id: 'trabalho-conversas',
        name: 'Conversas',
        fixed: true,
        conversations: [
          { id: 'aws', title: 'dúvida AWS', status: 'parado' },
          { id: 'daily', title: 'resumo da daily', status: 'parado' }
        ],
        archived: []
      }
    ]
  },
  {
    id: 'pessoal',
    name: 'Pessoal',
    initial: 'P',
    root: '~/projetos',
    projects: [
      {
        id: 'paulooza',
        name: 'Paulooza',
        conversations: [
          { id: 'etapa1', title: 'etapa 1 · esqueleto', status: 'esperando', pendentes: 1, pasta: 'paulooza' },
          { id: 'icone', title: 'ícone do app', status: 'parado', pasta: 'paulooza' }
        ],
        archived: [{ id: 'nome', title: 'escolher o nome', status: 'parado' }]
      },
      {
        id: 'foto',
        name: 'Desconto por foto',
        conversations: [
          { id: 'camera', title: 'protótipo da câmera', status: 'trabalhando', pasta: 'desconto-foto' },
          { id: 'preco', title: 'ideias de preço', status: 'parado' }
        ],
        archived: []
      },
      {
        id: 'pessoal-conversas',
        name: 'Conversas',
        fixed: true,
        conversations: [
          { id: 'alexa', title: 'me avisa na Alexa', status: 'parado' },
          { id: 'pao', title: 'receita de pão', status: 'parado' }
        ],
        archived: []
      }
    ]
  }
]

const GENERIC: Message[] = [
  { role: 'paulo', text: 'Pode dar uma olhada nisso pra mim?' },
  { role: 'claude', text: 'Claro. Vou ler o contexto do projeto e já te digo o que encontrei.' },
  { role: 'atividade', text: 'Leu memoria.md', detail: 'memória do projeto' }
]

export /** Comando longo (capturas do cartão de permissão). */
const LONG_CMD = `for n in 1101 1102 1103 1104; do gh pr view \$n --repo acme/loja --json title,state,mergeable,headRefName,baseRefName; git fetch origin pull/\$n/head:pr-\$n && git merge-tree --write-tree origin/main pr-\$n | head -1 && git log --oneline -3 pr-\$n; gh api graphql -f query='query { repository(owner:"NEJCPM", name:"loja") { pullRequest(number: '\$n') { mergeable reviewDecision } } }'; done && git push origin feat/ABC-1234-retry-pix-com-reenvio-quando-o-provider-devolve-409 --force-with-lease`

const MESSAGES: Record<string, Message[]> = {
  'tela-login': [
    {
      role: 'paulo',
      text: 'Precisamos trocar o login do app e do backend para o novo fluxo do Salesforce. Abre um worker para cada lado.'
    },
    {
      role: 'claude',
      text: 'Combinado. Li a memória do projeto: o customer já tem o client novo configurado em homologação. Vou dividir assim:'
    },
    { role: 'atividade', text: 'Abriu worker "tela de login · app"', detail: 'Bill · app-loja (cópia isolada)' },
    { role: 'atividade', text: 'Abriu worker "tela de login · backend"', detail: 'Steve · customer' },
    {
      role: 'worker',
      text: 'tela de login · backend concluiu',
      detail: 'Troca de token validada no customer. 12 testes passaram, nenhum falhou. Branch feat/ABC-13369-backend pronta para revisão.'
    },
    {
      role: 'claude',
      text: 'O backend está pronto. O app ainda está trabalhando: falta ajustar a tela de erro quando o token expira. Te aviso quando terminar.'
    }
  ],
  'tela-login-app': [
    { role: 'claude', text: 'Comecei pela tela de login. O app usa o fluxo antigo em src/auth/salesforce.ts.' },
    { role: 'atividade', text: 'Editou src/auth/salesforce.ts', detail: '+48 −31' },
    { role: 'atividade', text: 'Rodou npm test -- auth', detail: '9 passaram' },
    { role: 'paulo', text: 'Lembra de manter o botão "entrar com e-mail" para quem não usa SSO.' },
    {
      role: 'claude',
      text: 'Anotado. Mantive o botão e repassei isso para a conversa principal. Agora estou ajustando a mensagem de token expirado.'
    }
  ],
  'tela-login-backend': [
    { role: 'claude', text: 'Validei a troca de token no customer com o client novo.' },
    { role: 'atividade', text: 'Rodou npm test', detail: '12 passaram' },
    { role: 'claude', text: 'Pronto. A branch feat/ABC-13369-backend está pronta para revisão.' }
  ],
  'ne-1234': [
    { role: 'paulo', text: 'Os pagamentos PIX estão ficando em processing. Investiga o retry?' },
    { role: 'atividade', text: 'Leu src/pix/retry.ts', detail: 'loja' },
    {
      role: 'claude',
      text: 'Achei: o retry não reenvia quando o provider devolve 409. Quero rodar os testes de integração do PIX para confirmar.'
    },
    { role: 'permissao', text: 'Rodar comando', detail: 'npm run test:integration -- pix' }
  ],
  'sf-review': [
    { role: 'paulo', text: 'Revisa a PR 87 do loja pra mim.' },
    { role: 'claude', text: 'Revisei. Dois pontos precisam da sua decisão antes de eu comentar na PR.' },
    {
      role: 'permissao',
      text: 'Rodar um comando',
      detail: 'npm install --save-dev @types/aws-lambda@8.10.145 @aws-sdk/client-sqs@3.700.0 @aws-sdk/client-dynamodb@3.700.0 --workspace=packages/loja-retry-worker-com-um-nome-bem-comprido',
      permission: { requestId: 'r1', tool: 'Bash', state: 'permitido-sempre' }
    },
    {
      role: 'atividade',
      text: 'Rodou ' + LONG_CMD,
      tool: { name: 'Bash', input: LONG_CMD, output: 'ok', done: true }
    },
    { role: 'permissao', text: 'Rodar um comando', detail: LONG_CMD }
  ],
  'pix-logs': [
    { role: 'paulo', text: 'Puxa os logs da Lambda de retorno das últimas 24h.' },
    { role: 'claude', text: 'Este projeto chegou ao limite de uso que você definiu (80% da janela de 5h). Volto às 14h.' }
  ],
  etapa1: [
    { role: 'paulo', text: 'Monta o esqueleto visual do Paulooza com dados de exemplo.' },
    { role: 'atividade', text: 'Criou src/renderer/src/App.tsx', detail: 'paulooza' },
    { role: 'claude', text: 'Pronto. Deixei três identidades visuais para você escolher. Qual delas fica?' }
  ]
}


export function messagesFor(id: string): Message[] {
  return MESSAGES[id] ?? GENERIC
}

/** Painel de exemplo (SPEC seção 14). */
export const PAINEL: Omit<Painel, 'projectId' | 'colunas'> = {
  atualizadoAs: '14:32',
  resumo: [
    { label: 'a fazer', n: 3, tone: 'neutral' },
    { label: 'fazendo', n: 2, tone: 'accent' },
    { label: 'bloqueada', n: 1, tone: 'attention' },
    { label: 'validação', n: 1, tone: 'neutral' },
    { label: 'prontas', n: 4, tone: 'ok' },
    { label: 'testes passaram', n: 21, tone: 'ok' },
    { label: 'testes falharam', n: 1, tone: 'fail' }
  ],
  testes: [
    { caso: 'Login com SSO do Salesforce', status: 'passou', obs: 'app e backend' },
    { caso: 'Login com e-mail e senha', status: 'passou', obs: '' },
    { caso: 'Token expirado volta para a tela de login', status: 'falhou', obs: 'mensagem genérica; Bill ajustando' },
    { caso: 'Refresh de token em segundo plano', status: 'pendente', obs: 'depende do app' }
  ],
  notas:
    'Homologação usa o client novo desde segunda. Produção só depois da validação do time de CRM.\nNão mexer no fluxo de recuperação de senha nesta frente.'
}

export const PROFILES: Profile[] = RAW_PROFILES.map(({ root, ...p }) => ({
  ...p,
  roots: [root],
  instructions: '',
  account: { mode: 'app', conectada: true },
  projects: p.projects.map((pr) => ({ ...pr, pastas: pr.pastas ?? [] }))
}))
