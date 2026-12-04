import { createClient, type Session } from '@supabase/supabase-js'

// Publishable key: safe in the browser, row level security guards the data.
const sb = createClient('https://tociqcltnftunltgbrar.supabase.co', 'sb_publishable_NgZSoQf1KmZMky-mAA8YiQ_VGjVHPy_')

const LINKED = 'fengshui:linked-user'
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
    // First sync for this account on this device: the account's calendar wins, so a fresh
    // device never overwrites it with its starter data. After that, newest change wins.
    const first = localStorage.getItem(LINKED) !== session.user.id
    localStorage.setItem(LINKED, session.user.id)
    const remote = row ? Date.parse(row.updated_at) : 0
    if (row && (first || remote > (local.updated ?? 0))) replace({ ...row.data, updated: remote })
    else if (!row || (local.updated ?? 0) > remote) return push()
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
    if (!s) status('off')
    if (s?.user.id !== was) setTimeout(pull) // outside the auth callback, per supabase-js docs
  })
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull() })
  addEventListener('online', pull)
  setInterval(() => { if (document.visibilityState === 'visible') pull() }, 30_000) // pick up other devices' changes
  return {
    changed: () => { clearTimeout(timer); timer = window.setTimeout(push, 800) },
    // Upload anything still waiting, then sign out. The next sign-in on this device starts fresh.
    signOut: async () => {
      clearTimeout(timer)
      await push()
      localStorage.removeItem(LINKED)
      await sb.auth.signOut({ scope: 'local' }) // this device only; the default signs out every device
    },
  }
}

const back = () => location.origin + location.pathname
export const sendLink = (email: string) => sb.auth.signInWithOtp({ email, options: { emailRedirectTo: back() } })
export const signIn = (email: string, password: string) => sb.auth.signInWithPassword({ email, password })
export const signUp = (email: string, password: string) => sb.auth.signUp({ email, password, options: { emailRedirectTo: back() } })
export async function setPassword(password: string) {
  const r = await sb.auth.updateUser({ password })
  // A sign-in that expired elsewhere: drop it here too so the sign-in form comes back.
  if (r.error?.name === 'AuthSessionMissingError') await sb.auth.signOut({ scope: 'local' })
  return r
}
