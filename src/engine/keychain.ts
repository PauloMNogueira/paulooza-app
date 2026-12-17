// Segredos do app no Keychain do macOS (nunca em arquivo), pelo `security` do sistema.
// O segredo vai pela entrada padrão em hexadecimal (`security -i`), nunca na linha de comando,
// para não aparecer na lista de processos.
import { execFile, spawn } from 'node:child_process'

export interface SecretStore {
  get(): Promise<string | undefined>
  set(value: string): Promise<void>
  remove(): Promise<void>
}

const SECURITY = '/usr/bin/security'

/** Um item "senha genérica" do Keychain: serviço + conta. */
export class KeychainSecret implements SecretStore {
  private service: string
  private account: string
  constructor(service: string, account: string) {
    this.service = service
    this.account = account
  }

  get(): Promise<string | undefined> {
    return new Promise((resolve) => {
      execFile(SECURITY, ['find-generic-password', '-s', this.service, '-a', this.account, '-w'], { timeout: 15_000 }, (err, stdout) => {
        if (err) return resolve(undefined) // não existe (ou o Keychain recusou)
        const out = stdout.replace(/\n$/, '')
        // Valor com bytes não imprimíveis vem em hexadecimal.
        resolve(/^([0-9a-f]{2})+$/i.test(out) ? fromHex(out) : out)
      })
    })
  }

  set(value: string): Promise<void> {
    const hex = Buffer.from(value, 'utf8').toString('hex')
    const quote = (s: string): string => `"${s.replace(/["\\]/g, '\\$&')}"`
    return new Promise((resolve, reject) => {
      const p = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] })
      let err = ''
      p.stderr.on('data', (d) => (err += String(d)))
      p.on('error', reject)
      p.on('close', (code) => (code === 0 && !/error/i.test(err) ? resolve() : reject(new Error(`Keychain: ${err.trim() || `saiu com ${code}`}`))))
      p.stdin.end(`add-generic-password -U -s ${quote(this.service)} -a ${quote(this.account)} -l ${quote(this.service)} -X ${hex}\n`)
    })
  }

  remove(): Promise<void> {
    return new Promise((resolve) => {
      execFile(SECURITY, ['delete-generic-password', '-s', this.service, '-a', this.account], { timeout: 15_000 }, () => resolve())
    })
  }
}

function fromHex(hex: string): string {
  const s = Buffer.from(hex, 'hex').toString('utf8')
  return s.startsWith('{') ? s : hex
}

/** Para testes: guarda em memória. */
export class MemorySecret implements SecretStore {
  value: string | undefined
  async get(): Promise<string | undefined> {
    return this.value
  }
  async set(value: string): Promise<void> {
    this.value = value
  }
  async remove(): Promise<void> {
    this.value = undefined
  }
}
