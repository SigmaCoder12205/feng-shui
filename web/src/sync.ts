import { createClient, type Session } from '@supabase/supabase-js'

// Publishable key: safe in the browser, row level security guards the data.
const sb = createClient('https://tociqcltnftunltgbrar.supabase.co', 'sb_publishable_NgZSoQf1KmZMky-mAA8YiQ_VGjVHPy_')

export let session: Session | null = null
export type Status = 'off' | 'syncing' | 'synced' | 'error'

// ponytail: whole-calendar last-write-wins; per-block merge if two devices edit at the same moment matters.
export function startSync<T extends { updated?: number }>(
  get: () => T,
  replace: (d: T) => void,
  status: (s: Status, email?: string) => void,
) {
  let timer = 0
  const pull = async () => {
    if (!session) return status('off')
    status('syncing', session.user.email)
    const { data: row, error } = await sb.from('calendars').select('data, updated_at').maybeSingle()
    if (error) return status('error', session.user.email)
    const local = get()
    if (row && Date.parse(row.updated_at) > (local.updated ?? 0)) replace({ ...row.data, updated: Date.parse(row.updated_at) })
    else if (!row || (local.updated ?? 0) > Date.parse(row.updated_at)) return push()
    status('synced', session.user.email)
  }
  const push = async () => {
    if (!session) return
    status('syncing', session.user.email)
    const d = get()
    const { error } = await sb.from('calendars').upsert({ data: d, updated_at: new Date(d.updated ?? Date.now()).toISOString() })
    status(error ? 'error' : 'synced', session.user.email)
  }
  sb.auth.onAuthStateChange((_e, s) => {
    const was = session?.user.id
    session = s
    if (s?.user.id !== was) setTimeout(pull) // outside the auth callback, per supabase-js docs
  })
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull() })
  addEventListener('online', pull)
  return { changed: () => { clearTimeout(timer); timer = window.setTimeout(push, 800) } }
}

export const signIn = (email: string) =>
  sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } })
export const signOut = () => sb.auth.signOut()
