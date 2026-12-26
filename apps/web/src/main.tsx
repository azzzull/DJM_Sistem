import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './app/App'
import { startPwa } from './app/pwaUpdate'
import { AuthProvider } from './features/auth/AuthProvider'
import { supabase } from './features/auth/supabase'
import { seedHomeEntry } from './shared/pageHistory'
import './styles/index.css'

startPwa()
seedHomeEntry()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider client={supabase}>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
