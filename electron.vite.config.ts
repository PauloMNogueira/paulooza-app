import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { buildDateLabel, readBuildVersion } from './src/main/build-version'

// Versão (tag git) e data do build: aparecem no canto da janela e no "Sobre".
const { versao } = readBuildVersion(__dirname)
const define = {
  __PAULOOZA_VERSION__: JSON.stringify(process.env.PAULOOZA_VERSION || versao),
  __PAULOOZA_BUILD_DATE__: JSON.stringify(buildDateLabel())
}

export default defineConfig({
  main: {
    define,
    build: {
      rollupOptions: {
        // O motor (serviço local) sai como um segundo arquivo: out/main/engine.js
        input: { index: resolve('src/main/index.ts'), engine: resolve('src/engine/index.ts') }
      }
    }
  },
  preload: {},
  renderer: {
    define,
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    plugins: [react()]
  }
})
