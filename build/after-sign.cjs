// Assina o .app ad-hoc com o identificador do próprio app (dev.paulo.paulooza).
// Com `identity: null` o electron-builder não assina e o binário fica com a assinatura do
// linker do Electron (Identifier=Electron, Info.plist não vinculado, `codesign --verify` falha).
// Assim o macOS (notificações, permissões, log) enxerga o app como Paulooza, não como "Electron".
// Os helpers ganham o próprio bundle id (dev.paulo.paulooza.helper...) via Info.plist.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
