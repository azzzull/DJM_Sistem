import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { profileFailure, readStaffProfile } from './session-state'
import type { ProfileResult } from './session-state'

export async function verifyStaff(client: SupabaseClient, session: Session, signal: AbortSignal): Promise<ProfileResult> {
  try {
    // An auth event from another tab can arrive before its session is readable in local storage.
    const { data, error } = await client.schema('public').rpc('djm_my_profile')
      .setHeader('Authorization', `Bearer ${session.access_token}`)
      .abortSignal(signal)
    if (!navigator.onLine) return { status: 'error', issue: 'offline' }
    if (error) return profileFailure(error)
    const staff = readStaffProfile(data, session.user.id)
    return staff ? { status: 'authenticated', staff } : { status: 'denied' }
  } catch {
    return { status: 'error', issue: navigator.onLine ? 'profile' : 'offline' }
  }
}
