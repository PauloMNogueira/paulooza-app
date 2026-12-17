// Testes do modo "Perguntar só o arriscado". Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { classify, classifyBash } from './permissions.ts'

const ctx = { cwd: '/Users/paulo/projetos/site', extraDirs: ['/Users/paulo/projetos/api'] }
const bash = (cmd: string): string => classifyBash(cmd, ctx)

const permitidos = [
  // leitura e busca
  'ls -la',
  'cat README.md',
  'head -n 20 src/index.ts',
  'tail -f logs/app.log',
  'grep -rn "TODO" src',
  'rg "useState" src --type ts',
  'find . -name "*.ts"',
  'wc -l src/*.ts',
  'tree -L 2',
  'ls /Users/paulo/projetos/api',
  'cat ../api/README.md',
  'grep -r foo . 2>/dev/null | head -5',
  'cd src && ls',
  'sed -n 1,40p src/index.ts',
  // git de leitura
  'git status',
  'git log --oneline -10',
  'git diff HEAD~1',
  'git show abc123',
  'git branch -a',
  'git blame src/index.ts',
  'git --no-pager log -5',
  'git -C ../api status',
  // testes, lint e build locais
  'npm test',
  'npm run lint',
  'npm run build',
  'npm run test:unit',
  'pnpm test',
  'pnpm run build',
  'yarn test',
  'yarn lint',
  'go test ./...',
  'go vet ./...',
  'php artisan test',
  'pytest -q',
  'python -m pytest tests/',
  'npx tsc --noEmit',
  'NODE_ENV=test npm test',
  'npm run build 2>&1 | tail -20',
  // gh de leitura e git fetch/merge-tree
  'gh pr view 123',
  'gh pr list --state open',
  'gh pr diff 42',
  'gh pr checks 42',
  'gh issue view 7',
  'gh issue list -L 20',
  'gh api repos/o/r/pulls/1',
  'gh api -X GET repos/o/r/pulls -f state=open',
  "gh api graphql -f query='query { viewer { login } }'",
  'git fetch origin',
  'git merge-tree --write-tree origin/main HEAD',
  'git merge-base HEAD origin/main',
  'for n in 101 102 103; do gh pr view $n --json title,state; gh api graphql -f query="query { repository(owner:\"o\", name:\"r\") { pullRequest(number: $n) { mergeable } } }"; git fetch origin pull/$n/head; git merge-tree --write-tree origin/main FETCH_HEAD | head -1; git log --oneline -3 FETCH_HEAD; done',
  // curl de leitura
  'curl -sI https://example.com',
  'curl -s https://api.github.com/repos/x/y'
]

const perguntados = [
  // git que muda algo
  'git push',
  'git push origin main --force',
  'git commit -m "x"',
  'git merge main',
  'git rebase main',
  'git reset --hard HEAD~1',
  'git clean -fd',
  'git checkout -b nova',
  'git branch -D velha',
  'git branch nova',
  'git status && git push',
  // apagar arquivos
  'rm -rf dist',
  'rm arquivo.txt',
  'find . -name "*.log" -delete',
  // fora da pasta do projeto
  'cat /etc/hosts',
  'ls ~/Documents',
  'cat ../../outro/segredo.txt',
  'cd /tmp && ls',
  'grep -r senha ~',
  // instalar pacotes
  'npm install lodash',
  'npm i',
  'pnpm add react',
  'yarn add zod',
  'pip install requests',
  'brew install jq',
  'composer require x/y',
  // deploy, nuvem e banco
  'npm run deploy',
  'aws s3 ls',
  'gcloud projects list',
  'kubectl get pods',
  'terraform apply',
  'tofu plan',
  'psql -c "select 1"',
  'mysql -e "show tables"',
  // curl/wget com escrita
  'curl -X POST https://api.x.com/y',
  'curl -XDELETE https://api.x.com/y/1',
  'curl --request PUT https://api.x.com',
  'curl -d "a=1" https://api.x.com',
  'curl --data-raw "{}" https://api.x.com',
  'curl -o arquivo.zip https://x.com/a.zip',
  'wget https://x.com/a.zip',
  // gh e compostos com alguma parte arriscada
  'gh pr merge 42',
  'gh pr create --fill',
  'gh issue close 7',
  'gh api -X POST repos/o/r/issues',
  'gh api repos/o/r/issues -f title=x',
  'gh api --method DELETE repos/o/r/git/refs/heads/x',
  "gh api graphql -f query='mutation { addStar(input:{starrableId:\"x\"}) { clientMutationId } }'",
  'gh api repos/o/r --input body.json',
  'for n in 1 2; do gh pr view $n; gh pr merge $n; done',
  'for n in 1 2; do git fetch; git push; done',
  'git status; rm -rf node_modules',
  'ls | xargs rm',
  'git fetch --prune',
  'cat $HOME/.ssh/id_rsa',
  // sudo e outros
  'sudo ls',
  'echo oi > arquivo.txt',
  'cat a >> b',
  'sed -i "s/a/b/" src/x.ts',
  'echo $(whoami)',
  'ls `pwd`',
  'node script.js',
  'python manage.py migrate',
  'make deploy',
  'chmod +x run.sh',
  'mv a b',
  'cp a /tmp/b'
]

// Raízes do perfil: ler outros projetos roda direto; editar, testar e buildar lá, não.
const rctx = { ...ctx, readDirs: ['/Users/paulo/projetos'] }
const rbash = (cmd: string): string => classifyBash(cmd, rctx)

test('raízes do perfil: leitura em outro projeto roda direto, o resto pergunta', () => {
  const ok = [
    'cd /Users/paulo/projetos/paulooza && ls; cat package.json | head -40; grep -rIl -i "lava" --include=*.css . 2>/dev/null | grep -v node_modules | head',
    'cd /Users/paulo/projetos/paulooza && sed -n 30,60p src/identity.tsx; ls node_modules 2>/dev/null | wc -l',
    'cat /Users/paulo/projetos/outro/README.md',
    'git -C /Users/paulo/projetos/outro log --oneline -5',
    'ls /Users/paulo/projetos'
  ]
  for (const cmd of ok) assert.equal(rbash(cmd), 'permitir', cmd)
  const ask = [
    'cd /Users/paulo/projetos/outro && npm test',
    'cd /Users/paulo/projetos/outro && npm run build',
    'cat /Users/paulo/.ssh/id_rsa',
    'ls ~/Documents',
    'cd /Users/paulo && ls'
  ]
  for (const cmd of ask) assert.equal(rbash(cmd), 'perguntar', cmd)
  assert.equal(classify('Read', { file_path: '/Users/paulo/projetos/outro/a.ts' }, rctx), 'permitir')
  assert.equal(classify('Edit', { file_path: '/Users/paulo/projetos/outro/a.ts' }, rctx), 'perguntar')
  assert.equal(classify('Write', { file_path: '/Users/paulo/projetos/outro/a.ts' }, rctx), 'perguntar')
})

test('informações do Mac, versões e ajuda rodam direto', () => {
  const ok = [
    'sw_vers',
    'uname -m',
    'sysctl -n machdep.cpu.brand_string',
    'for c in node npm brew swift; do printf "%-15s " $c; command -v $c || echo "-"; done',
    'node -v 2>/dev/null; claude --version 2>/dev/null',
    'echo "CFG=$CLAUDE_CONFIG_DIR"; claude --help | grep -E -- "--(model|output-format)"',
    'brew list',
    'brew info whisper-cpp'
  ]
  for (const cmd of ok) assert.equal(bash(cmd), 'permitir', cmd)
  const ask = [
    'sysctl -w kern.maxfiles=1000',
    'sysctl kern.maxfiles=1000',
    'command rm -rf x',
    'brew install whisper-cpp',
    'brew upgrade',
    'node script.js --version',
    './claude --help',
    'brew install whisper-cpp 2>&1 | tail -3; mkdir -p ~/.copiloto/models && cd ~/.copiloto/models && curl -sL -o m.bin https://x.com/m.bin',
    'echo $(cat ~/.ssh/id_rsa)'
  ]
  for (const cmd of ask) assert.equal(bash(cmd), 'perguntar', cmd)
})

test('roda direto o que é leitura, git de leitura, testes, lint e build', () => {
  for (const cmd of permitidos) assert.equal(bash(cmd), 'permitir', cmd)
})

test('pergunta o que é arriscado', () => {
  for (const cmd of perguntados) assert.equal(bash(cmd), 'perguntar', cmd)
})

test('edições de arquivo: direto dentro das pastas, pergunta fora', () => {
  assert.equal(classify('Edit', { file_path: '/Users/paulo/projetos/site/src/a.ts' }, ctx), 'permitir')
  assert.equal(classify('Write', { file_path: '/Users/paulo/projetos/api/novo.ts' }, ctx), 'permitir')
  assert.equal(classify('MultiEdit', { file_path: 'src/relativo.ts' }, ctx), 'permitir')
  assert.equal(classify('Write', { file_path: '/Users/paulo/.zshrc' }, ctx), 'perguntar')
  assert.equal(classify('Edit', { file_path: '/Users/paulo/projetos/site/../outro/a.ts' }, ctx), 'perguntar')
  assert.equal(classify('Edit', {}, ctx), 'perguntar')
})

test('ferramentas de leitura do Claude rodam direto (dentro das pastas)', () => {
  assert.equal(classify('Read', { file_path: '/Users/paulo/projetos/site/README.md' }, ctx), 'permitir')
  assert.equal(classify('Glob', { pattern: '**/*.ts' }, ctx), 'permitir')
  assert.equal(classify('Grep', { pattern: 'foo', path: 'src' }, ctx), 'permitir')
  assert.equal(classify('WebSearch', { query: 'x' }, ctx), 'permitir')
  assert.equal(classify('WebFetch', { url: 'https://x.com' }, ctx), 'permitir')
  assert.equal(classify('Read', { file_path: join(homedir(), '.ssh/id_rsa') }, ctx), 'perguntar')
  assert.equal(classify('Grep', { pattern: 'x', path: '/etc' }, ctx), 'perguntar')
})

test('ferramentas desconhecidas e MCPs perguntam', () => {
  assert.equal(classify('mcp__jira__transition', {}, ctx), 'perguntar')
  assert.equal(classify('Bash', { command: '' }, ctx), 'perguntar')
})
