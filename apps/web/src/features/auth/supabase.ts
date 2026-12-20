import { createClient } from '@supabase/supabase-js'
import type { SupabaseConfig } from './config'
import { trackAppRequest } from '../../app/pwaUpdate'

declare const __DJM_SUPABASE_CONFIG__: SupabaseConfig | null

const config = __DJM_SUPABASE_CONFIG__

export const supabase = config
  ? createClient(config.url, config.key, {
      db: { schema: 'public' },
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      global: {
        fetch(input, init) {
          const url = input instanceof Request ? input.url : String(input)
          const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
          if (url.startsWith(`${config.url}/rest/v1/`) && method !== 'GET' && method !== 'HEAD') {
            return trackAppRequest(fetch(input, init))
          }
          if (!url.startsWith(`${config.url}/auth/v1/`)) return fetch(input, init)
          const timeout = AbortSignal.timeout(12_000)
          const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
          return fetch(input, { ...init, signal: requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout })
        },
      },
    })
  : null
