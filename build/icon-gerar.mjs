// Gera as opções do ícone do Paulooza a partir da marca Lava (mesma geometria das manchas do app).
// Escolhida pelo Paulo em 06/12/2026: "rosa" (build/icon.svg). Uso: node build/icon-gerar.mjs <pasta>
const out = process.argv[2]
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 } }
function smoothClosed(pts) {
  const n = pts.length; let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n]
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${c1[0].toFixed(2)},${c1[1].toFixed(2)} ${c2[0].toFixed(2)},${c2[1].toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`
  }
  return d + 'Z'
}
function ring(r, count, jitter, cx = 50, cy = 50, radius = 40) {
  const pts = []; const rot = r() * Math.PI * 2
  for (let i = 0; i < count; i++) {
    const a = rot + (i / count) * Math.PI * 2 + (r() - 0.5) * (Math.PI / count) * 0.6
    const rr = radius * (1 - jitter / 2 + r() * jitter)
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
  }
  return pts
}
const lava = (seed) => smoothClosed(ring(rng(seed * 7919 + 17), 5, 0.32, 50, 50, 42))
const A = lava(3), B = lava(8)
// Marca: mancha A (100%) e gota B (55%, embaixo à direita), como no wordmark.
const mark = (a, b, blend) => `
  <g transform="translate(180 194) scale(5.1)"><path d="${A}" fill="${a}"/></g>
  <g transform="translate(508 540) scale(2.8)" style="mix-blend-mode:${blend}"><path d="${B}" fill="${b}"/></g>`
const squircle = (fill, extra = '') => `
  <defs>
    <filter id="sh" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.22"/></filter>
    ${extra}
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="${fill}" filter="url(#sh)"/>`
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${body}</svg>`
const options = {
  creme: svg(squircle('#FFF5EC') + mark('#FF3E8A', '#FFD23F', 'multiply')),
  noite: svg(squircle('#1B1720') + mark('#FF3E8A', '#FFD23F', 'normal')),
  rosa: svg(squircle('url(#g)', '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF5A9A"/><stop offset="1" stop-color="#E8336F"/></linearGradient>') + mark('#FFF5EC', '#FFD23F', 'normal'))
}
for (const [k, v] of Object.entries(options)) writeFileSync(`${out}/${k}.svg`, v)
console.log(Object.keys(options).join(' '))
