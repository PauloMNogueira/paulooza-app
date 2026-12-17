import { useEffect, useState, type ReactElement } from 'react'
import { RefreshCw } from 'lucide-react'
import { useClient, type LinhaGasto, type ProfileId, type ResumoGasto, type UsoModelo } from '@/api'

const PERIODOS = [
  { dias: 1, rotulo: 'Hoje' },
  { dias: 7, rotulo: '7 dias' },
  { dias: 30, rotulo: '30 dias' }
]

const tokens = (u: UsoModelo): number => u.input + u.output + u.cacheRead + u.cacheWrite

/** 1234 → "1,2 mil"; 3_400_000 → "3,4 mi" */
export function fmtTokens(n: number): string {
  const f = (x: number): string => x.toLocaleString('pt-BR', { maximumFractionDigits: x < 10 ? 1 : 0 })
  if (n >= 1_000_000) return `${f(n / 1_000_000)} mi`
  if (n >= 1_000) return `${f(n / 1_000)} mil`
  return String(Math.round(n))
}

export function fmtCusto(usd: number): string {
  return usd.toLocaleString('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: usd < 1 ? 3 : 2 })
}

/** Gasto de tokens do perfil (SPEC seção 17b): quem mais consome, por tipo, item e modelo. */
export function GastoSection({ profileId }: { profileId: ProfileId }): ReactElement {
  const client = useClient()
  const [dias, setDias] = useState(7)
  const [resumo, setResumo] = useState<ResumoGasto>()
  const [erro, setErro] = useState<string>()
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let vivo = true
    setErro(undefined)
    client
      .getGasto(profileId, dias)
      .then((r) => vivo && setResumo(r))
      .catch((e: unknown) => vivo && setErro(e instanceof Error ? e.message : String(e)))
    return () => {
      vivo = false
    }
  }, [client, profileId, dias, tick])

  return (
    <section className="painel-section gasto">
      <h2>Gasto de tokens</h2>
      <p className="section-help">
        Tudo o que as conversas, workers, agentes e o próprio app pediram ao Claude. O valor é estimado pelo preço de lista: no
        plano por assinatura, serve para comparar o que mais consome.
      </p>
      <div className="gasto-bar">
        <div className="chips">
          {PERIODOS.map((p) => (
            <button key={p.dias} className={`chip chip-btn ${dias === p.dias ? 'on' : ''}`} onClick={() => setDias(p.dias)}>
              {p.rotulo}
            </button>
          ))}
        </div>
        <button className="icon-btn" aria-label="Atualizar" title="Atualizar" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw size={13} />
        </button>
      </div>
      {erro && <p className="form-error">{erro}</p>}
      {resumo && resumo.vezes === 0 && <p className="muted">Nada registrado neste período.</p>}
      {resumo && resumo.vezes > 0 && (
        <>
          <p className="gasto-total">
            <strong>{fmtCusto(resumo.total.custo)}</strong>
            <span className="muted">
              {' '}
              · {fmtTokens(tokens(resumo.total))} tokens ({fmtTokens(resumo.total.cacheRead)} lidos do cache) · {resumo.vezes}{' '}
              {resumo.vezes === 1 ? 'resposta' : 'respostas'}
            </span>
          </p>
          <Tabela titulo="Por tipo" linhas={resumo.porTipo} total={resumo.total.custo} />
          <Tabela titulo="Quem mais gastou" linhas={resumo.porItem} total={resumo.total.custo} />
          <Tabela titulo="Por modelo" linhas={resumo.porModelo} total={resumo.total.custo} />
        </>
      )}
    </section>
  )
}

function Tabela({ titulo, linhas, total }: { titulo: string; linhas: LinhaGasto[]; total: number }): ReactElement | null {
  if (!linhas.length) return null
  return (
    <div className="gasto-tabela">
      <h3>{titulo}</h3>
      <ul>
        {linhas.map((l) => (
          <li key={l.chave} className="gasto-linha">
            <span className="gasto-rotulo" title={l.rotulo}>
              {l.rotulo}
            </span>
            <span className="gasto-medidor" aria-hidden="true">
              <span style={{ width: `${total > 0 ? Math.max(2, (l.uso.custo / total) * 100) : 0}%` }} />
            </span>
            <span className="gasto-valor">{fmtCusto(l.uso.custo)}</span>
            <span className="gasto-sub muted">
              {fmtTokens(tokens(l.uso))} · {l.vezes}×
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
