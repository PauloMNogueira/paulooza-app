import { createContext, useContext } from 'react'
import { createMockClient } from './mock-client'
import { createEngineClient } from './engine-client'
import type { PauloozaClient } from './types'

export * from './types'

/**
 * Cliente do motor local quando o app o iniciou; dados de exemplo no modo de
 * screenshots da etapa 1 (ou fora do Electron).
 */
export async function createClient(): Promise<{ client: PauloozaClient; mock: boolean }> {
  const bridge = window.paulooza
  if (bridge?.engineInfo && !bridge.mockData) {
    const info = await bridge.engineInfo()
    return { client: createEngineClient(() => bridge.engineInfo(), info), mock: false }
  }
  return { client: createMockClient(), mock: true }
}

export const ClientContext = createContext<PauloozaClient>(createMockClient())
export const useClient = (): PauloozaClient => useContext(ClientContext)
