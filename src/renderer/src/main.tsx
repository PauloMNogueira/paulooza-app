import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/shrikhand/latin-400.css'
import '@fontsource/bungee/latin-400.css'
import '@fontsource/bagel-fat-one/latin-400.css'
import '@fontsource/unbounded/latin-700.css'
import '@fontsource/oswald/latin-600.css'
import '@fontsource/righteous/latin-400.css'
import '@fontsource/fraunces/latin-700.css'
import '@fontsource/bricolage-grotesque/latin-700.css'
import './styles.css'
import { App } from './App'
import { ClientContext, createClient } from './api'

createClient().then(({ client, mock }) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ClientContext.Provider value={client}>
        <App mock={mock} />
      </ClientContext.Provider>
    </StrictMode>
  )
)
