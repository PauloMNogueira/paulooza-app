// As 3 variações de identidade: paleta + fonte de display + forma das manchas.
import { useId, type CSSProperties, type ReactElement } from 'react'

export type VariantId = 'palco' | 'recorte' | 'lava'
export type BlobKind = 'tinta' | 'recorte' | 'lava'

export interface Variant {
  id: VariantId
  label: string
  descricao: string
  font: string
  blob: BlobKind
  /** Paleta de festival (5 cores), usada só em momentos de marca. */
  palette: string[]
  pessoal: string
  trabalho: string
}

export const VARIANTS: Variant[] = [
  {
    id: 'palco',
    label: 'Palco',
    descricao: 'Shrikhand, letreiro retrô; magenta, laranja e turquesa; manchas de tinta com respingos.',
    font: "'Shrikhand', ui-rounded, system-ui",
    blob: 'tinta',
    palette: ['#E5177E', '#FF6A13', '#FFC21A', '#00A99D', '#6C3FC9'],
    pessoal: '#F26419',
    trabalho: '#0E9E94'
  },
  {
    id: 'recorte',
    label: 'Recorte',
    descricao: 'Bungee, letreiro de rua; vermelho-tomate, cobalto e mostarda; papel recortado com tesoura.',
    font: "'Bungee', ui-rounded, system-ui",
    blob: 'recorte',
    palette: ['#EF3E2D', '#F2A900', '#2B59E0', '#0F9F7A', '#F364A2'],
    pessoal: '#E8452F',
    trabalho: '#2E5BDB'
  },
  {
    id: 'lava',
    label: 'Lava',
    descricao: 'Bagel Fat One, letras gordas e redondas; rosa-choque, tangerina e azul-céu; manchas lisas de lâmpada de lava.',
    font: "'Bagel Fat One', ui-rounded, system-ui",
    blob: 'lava',
    palette: ['#FF3E8A', '#FF8A00', '#FFD23F', '#1EA7E8', '#7BC950'],
    pessoal: '#F23D86',
    trabalho: '#1A9BDB'
  }
]

export function variantById(id: string): Variant {
  return VARIANTS.find((v) => v.id === id) ?? VARIANTS[0]
}

// ---------- fontes de display (teste depois da escolha da Lava) ----------

export type DisplayFontId = 'unbounded' | 'oswald' | 'righteous' | 'fraunces' | 'bricolage'

export interface DisplayFont {
  id: DisplayFontId
  label: string
  estilo: string
  descricao: string
  family: string
  weight: number
  /** Espaçamento entre letras, em em. */
  tracking: number
}

export const DISPLAY_FONTS: DisplayFont[] = [
  {
    id: 'unbounded',
    label: 'Unbounded',
    estilo: 'Geométrica arredondada',
    descricao: 'Larga e redonda, cara de cartaz de palco moderno; marcante no logo e ainda limpa em títulos.',
    family: "'Unbounded', system-ui, sans-serif",
    weight: 700,
    tracking: -0.01
  },
  {
    id: 'oswald',
    label: 'Oswald',
    estilo: 'Grotesca condensada',
    descricao: 'Alta e estreita, como lista de atrações no cartaz; ocupa pouco espaço e lê rápido.',
    family: "'Oswald', system-ui, sans-serif",
    weight: 600,
    tracking: 0.01
  },
  {
    id: 'righteous',
    label: 'Righteous',
    estilo: 'Letreiro com personalidade',
    descricao: 'Letreiro retrô dos anos 70, curvas de neon; divertida sem ser pesada como a Bagel.',
    family: "'Righteous', system-ui, sans-serif",
    weight: 400,
    tracking: 0
  },
  {
    id: 'fraunces',
    label: 'Fraunces',
    estilo: 'Serifada display moderna',
    descricao: 'Serifada macia com contraste e curvas gordinhas; cara de pôster de festival indie, elegante.',
    family: "'Fraunces', Georgia, serif",
    weight: 700,
    tracking: -0.015
  },
  {
    id: 'bricolage',
    label: 'Bricolage Grotesque',
    estilo: 'Mais sóbria',
    descricao: 'Grotesca contemporânea com pequenos detalhes de tinta; a mais calma das cinco para o dia inteiro.',
    family: "'Bricolage Grotesque', system-ui, sans-serif",
    weight: 700,
    tracking: -0.02
  }
]

export function displayFontById(id: string | undefined): DisplayFont | undefined {
  return DISPLAY_FONTS.find((f) => f.id === id)
}

/** Variáveis CSS da fonte de display. */
export function displayFontStyle(f: DisplayFont): CSSProperties {
  return {
    ['--font-display' as string]: f.family,
    ['--font-display-weight' as string]: String(f.weight),
    ['--font-display-tracking' as string]: `${f.tracking}em`
  } as CSSProperties
}

/** Variáveis CSS da variação (cores de perfil e fonte de display). */
export function variantStyle(v: Variant, font?: DisplayFont): CSSProperties {
  const vars: Record<string, string> = {
    '--font-display': v.font,
    '--font-display-weight': '400',
    '--font-display-tracking': '0.01em',
    '--c-pessoal': v.pessoal,
    '--c-trabalho': v.trabalho
  }
  v.palette.forEach((c, i) => (vars[`--festival-${i + 1}`] = c))
  return { ...(vars as CSSProperties), ...(font ? displayFontStyle(font) : {}) }
}

// ---------- manchas ----------

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

type Pt = [number, number]

function smoothClosed(pts: Pt[]): string {
  // Catmull-Rom fechado convertido para curvas de Bézier.
  const n = pts.length
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]
    const p1 = pts[i]
    const p2 = pts[(i + 1) % n]
    const p3 = pts[(i + 2) % n]
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return d + 'Z'
}

function ring(r: () => number, count: number, jitter: number, cx = 50, cy = 50, radius = 40): Pt[] {
  const pts: Pt[] = []
  const rot = r() * Math.PI * 2
  for (let i = 0; i < count; i++) {
    const a = rot + (i / count) * Math.PI * 2 + (r() - 0.5) * (Math.PI / count) * 0.6
    const rr = radius * (1 - jitter / 2 + r() * jitter)
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
  }
  return pts
}

/** Caminhos SVG (viewBox 0 0 100 100) da mancha de cada variação. */
export function blobPaths(kind: BlobKind, seed: number, drops = true): string[] {
  const r = rng(seed * 7919 + 17)
  if (kind === 'recorte') {
    // papel recortado: polígono de lados retos e irregulares
    const pts = ring(r, 7 + Math.floor(r() * 3), 0.42, 50, 50, 43)
    return [`M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}Z`]
  }
  if (kind === 'lava') {
    // lâmpada de lava: poucos pontos, bem lisa
    return [smoothClosed(ring(r, 5, 0.32, 50, 50, 42))]
  }
  // tinta: borda nervosa + respingos
  const main = smoothClosed(ring(r, 11, 0.36, 48, 50, 38))
  if (!drops) return [smoothClosed(ring(rng(seed * 7919 + 17), 11, 0.3, 50, 50, 44))]
  const splashes: string[] = []
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2
    const dist = 41 + r() * 6
    const cx = 50 + Math.cos(a) * dist
    const cy = 50 + Math.sin(a) * dist
    const rad = 2 + r() * 3.2
    splashes.push(`M${(cx - rad).toFixed(1)},${cy.toFixed(1)}a${rad.toFixed(1)},${rad.toFixed(1)} 0 1,0 ${(rad * 2).toFixed(1)},0a${rad.toFixed(1)},${rad.toFixed(1)} 0 1,0 ${(-rad * 2).toFixed(1)},0Z`)
  }
  return [main, ...splashes]
}

export function Blob({
  kind,
  seed,
  color,
  className,
  style,
  drops = true,
  shine = false
}: {
  drops?: boolean
  /** Um reflexo de luz atravessa a mancha de vez em quando (perfil com algo trabalhando). */
  shine?: boolean
  kind: BlobKind
  seed: number
  color: string
  className?: string
  style?: CSSProperties
}): ReactElement {
  const id = useId().replace(/:/g, '')
  const paths = blobPaths(kind, seed, drops)
  return (
    <svg className={className} style={style} viewBox="0 0 100 100" aria-hidden="true">
      {paths.map((d, i) => (
        <path key={i} d={d} style={{ fill: color }} />
      ))}
      {shine && (
        <>
          <defs>
            <clipPath id={`clip-${id}`}>
              {paths.map((d, i) => (
                <path key={i} d={d} />
              ))}
            </clipPath>
            <linearGradient id={`shine-${id}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0.42" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#clip-${id})`}>
            <rect className="blob-shine" x="-40" y="-30" width="34" height="160" fill={`url(#shine-${id})`} transform="rotate(20 50 50)" />
          </g>
        </>
      )}
    </svg>
  )
}

/** Logo "Paulooza": uma mancha como marca, ao lado da palavra na fonte de display (nunca atrás do texto). */
export function Wordmark({
  variant,
  size = 22,
  font
}: {
  variant: Variant
  size?: number
  /** Sem fonte explícita, usa a fonte de display em uso (var(--font-display)). */
  font?: DisplayFont | 'variant'
}): ReactElement {
  const textStyle: CSSProperties =
    font === 'variant'
      ? { fontFamily: variant.font, fontWeight: 400 }
      : font
        ? { fontFamily: font.family, fontWeight: font.weight, letterSpacing: `${font.tracking}em` }
        : {}
  return (
    <span className="wordmark" style={{ fontSize: size }}>
      <span className="wordmark-mark" aria-hidden="true">
        <Blob kind={variant.blob} seed={3} color={variant.palette[0]} className="wordmark-blob a" drops={false} />
        <Blob kind={variant.blob} seed={8} color={variant.palette[2]} className="wordmark-blob b" drops={false} />
      </span>
      <span className="wordmark-text" style={textStyle}>
        Paulooza
      </span>
    </span>
  )
}
