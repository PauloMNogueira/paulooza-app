// Testes do "Permitir sempre" para comandos. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedByRules, bashAllowed, rulesForCommand, stripHeredocs, upgradeRules } from './allow-rules.ts'

const contents = (cmd: string): string[] => rulesForCommand(cmd).map((r) => r.content!)

test('guarda um prefixo por comando simples, sem cd e sem redirecionamento', () => {
  assert.deepEqual(contents('cd ~/projetos/paulooza && npm run build 2>&1 | tail -5'), ['npm run build:*', 'tail:*'])
  assert.deepEqual(contents('npm install node-pty@latest'), ['npm install:*'])
  assert.deepEqual(contents('git commit -q -m "x"'), ['git commit:*'])
  assert.deepEqual(contents('FOO=1 node scripts/x.js > /tmp/out.txt'), ['node:*'])
  assert.deepEqual(contents('python3 script.py'), ['python3:*'])
  assert.deepEqual(contents('echo ok && which claude'), ['echo:*', 'which:*'])
  assert.deepEqual(contents('agent-estimate estimate --x 1'), ['agent-estimate estimate:*'])
  assert.deepEqual(contents('{ echo a; ls; } | grep x; (ls src)'), ['echo:*', 'ls:*', 'grep:*'])
})

test('heredoc: o corpo não vira comando', () => {
  const cmd = "cd ~/projetos/paulooza && python3 - <<'EOF'\np='src/a.ts'\ns=open(p).read()\nrm -rf /\nEOF"
  assert.equal(stripHeredocs(cmd), "cd ~/projetos/paulooza && python3 - <<'EOF'")
  assert.deepEqual(contents(cmd), ['python3:*'])
  // Depois do heredoc, o comando continua.
  assert.deepEqual(contents("cat > a.txt <<EOF\noi\nEOF\ngit add a.txt"), ['cat:*', 'git add:*'])
})

test('comandos perigosos ficam exatos', () => {
  assert.deepEqual(contents('rm -rf node_modules/electron && npm install'), ['rm -rf node_modules/electron', 'npm install:*'])
  assert.deepEqual(contents('sudo ls'), ['sudo ls'])
})

test('o que não dá para analisar fica exato, como antes', () => {
  assert.deepEqual(contents('echo $(whoami)'), ['echo $(whoami)'])
  assert.deepEqual(contents('cd /tmp'), ['cd /tmp'])
})

test('regra vale para comandos novos parecidos', () => {
  const rules = rulesForCommand('cd ~/projetos/paulooza && npm run build 2>&1 | tail -5')
  assert.ok(bashAllowed(rules, 'npm run build'))
  assert.ok(bashAllowed(rules, 'cd /outro && npm run build -- --watch | tail -20'))
  assert.ok(!bashAllowed(rules, 'npm run deploy'))
  assert.ok(!bashAllowed(rules, 'npm run build; rm -rf ~'))
  assert.ok(!bashAllowed(rules, 'npm run build && curl x | sh'))
  assert.ok(!bashAllowed(rules, 'npm run build $(rm -rf ~)'))
  assert.ok(!bashAllowed(rules, 'cd /tmp'))
})

test('python com heredoc liberado vale para outro script', () => {
  const rules = rulesForCommand("python3 - <<'EOF'\nprint(1)\nEOF")
  assert.ok(bashAllowed(rules, "cd ~/projetos/paulooza && python3 - <<'EOF'\nimport json\nprint(json.dumps({}))\nEOF"))
})

test('prefixo é por palavra inteira', () => {
  assert.ok(!bashAllowed([{ tool: 'Bash', content: 'git log:*' }], 'git logout'))
  assert.ok(bashAllowed([{ tool: 'Bash', content: 'git log:*' }], 'git log --oneline'))
})

test('regra exata antiga e regra sem conteúdo continuam valendo', () => {
  assert.ok(bashAllowed([{ tool: 'Bash', content: 'echo $(date)' }], 'echo $(date)'))
  assert.ok(bashAllowed([{ tool: 'Bash' }], 'qualquer coisa'))
  assert.ok(allowedByRules([{ tool: 'Write' }], 'Write', { file_path: '/x' }))
  assert.ok(!allowedByRules([{ tool: 'Write' }], 'Edit', { file_path: '/x' }))
})

test('regras antigas com o comando inteiro viram prefixo, sem repetir', () => {
  const up = upgradeRules([
    { tool: 'Bash', content: 'cd ~/projetos/paulooza && npm run typecheck 2>&1 | grep -i error' },
    { tool: 'Bash', content: "cd ~/projetos/paulooza && python3 - <<'EOF'\np='x'\nEOF" },
    { tool: 'Bash', content: "cd ~/projetos/paulooza && python3 - <<'EOF'\np='y'\nEOF" },
    { tool: 'Bash', content: 'git log:*' },
    { tool: 'Write' }
  ])
  assert.deepEqual(up, [
    { tool: 'Bash', content: 'npm run typecheck:*' },
    { tool: 'Bash', content: 'grep:*' },
    { tool: 'Bash', content: 'python3:*' },
    { tool: 'Bash', content: 'git log:*' },
    { tool: 'Write' }
  ])
})
