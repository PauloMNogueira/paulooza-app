import type { Conversation, Profile, Project, SidebarOrder, Worker } from '@/api'

export type Selection =
  | { kind: 'conversa'; id: string }
  | { kind: 'worker'; id: string; parentId: string }
  | { kind: 'painel'; projectId: string }
  | { kind: 'jira' }
  | { kind: 'claude' }
  | { kind: 'inicio' }
  | { kind: 'perfil' }
  | { kind: 'nova' }
  | { kind: 'identidades' }
  | { kind: 'fontes' }

export function sameSelection(a: Selection | undefined, b: Selection): boolean {
  if (!a || a.kind !== b.kind) return false
  if (a.kind === 'conversa' && b.kind === 'conversa') return a.id === b.id
  if (a.kind === 'worker' && b.kind === 'worker') return a.id === b.id
  if (a.kind === 'painel' && b.kind === 'painel') return a.projectId === b.projectId
  return true
}

/** Aplica a ordem salva; itens novos vão para o fim (conversa nova entra no fim). */
export function applyOrder<T extends { id: string }>(items: T[], ids: string[] | undefined): T[] {
  if (!ids) return items
  const pos = new Map(ids.map((id, i) => [id, i]))
  return [...items].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9))
}

export function orderedProjects(profile: Profile, order: SidebarOrder): Project[] {
  const movable = profile.projects.filter((p) => !p.fixed)
  const agentes = profile.projects.filter((p) => p.agentes)
  const fixed = profile.projects.filter((p) => p.fixed && !p.agentes)
  // "Agentes" sempre no topo; "Conversas" sempre no fim (SPEC seções 3 e 16).
  return [...agentes, ...applyOrder(movable, order.projects[profile.id]), ...fixed].map((p) => ({
    ...p,
    conversations: applyOrder(p.conversations, order.conversations[p.id])
  }))
}

export interface Found {
  profile: Profile
  project: Project
  conversation: Conversation
  worker?: Worker
}

export function findConversation(profiles: Profile[], id: string): Found | undefined {
  for (const profile of profiles)
    for (const project of profile.projects)
      for (const conversation of [...project.conversations, ...(project.painelWorkers ?? []), ...project.archived]) {
        if (conversation.id === id) return { profile, project, conversation }
        const worker = conversation.workers?.find((w) => w.id === id)
        if (worker) return { profile, project, conversation, worker }
      }
  return undefined
}

/** Alguma conversa ou worker do perfil está trabalhando agora (o ícone do perfil "respira"). */
export function isWorking(profile: Profile): boolean {
  return profile.projects
    .flatMap((p) => [...p.conversations, ...(p.painelWorkers ?? [])])
    .some((c) => c.status === 'trabalhando' || (c.workers ?? []).some((w) => w.status === 'trabalhando'))
}

export function waitingCount(profile: Profile): number {
  return profile.projects
    .flatMap((p) => [...p.conversations, ...(p.painelWorkers ?? [])])
    .flatMap((c) => [c, ...(c.workers ?? [])])
    .reduce((n, c) => n + (c.status === 'esperando' ? ('pendentes' in c && c.pendentes ? c.pendentes : 1) : 0), 0)
}
