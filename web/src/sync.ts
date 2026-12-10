import { createClient, type Session } from '@supabase/supabase-js'

// Publishable key: safe in the browser, row level security guards the data.
const sb = createClient('https://tociqcltnftunltgbrar.supabase.co', 'sb_publishable_NgZSoQf1KmZMky-mAA8YiQ_VGjVHPy_')

const LINKED = 'fengshui:linked-user'
export let session: Session | null = null
export type Status = 'off' | 'syncing' | 'synced' | 'offline' | 'error'
// A failure while the device has no connection is "offline", not an error: it heals by itself.
const failed = (): Status => navigator.onLine ? 'error' : 'offline'

// The whole calendar is one row. Before writing, a device checks whether another device has
// written since it last looked; if so it folds the other copy in (see `merge`) rather than
// overwriting it.
// Deletions travel as `gone` ids inside the row, so merging never resurrects them.
// ponytail: `gone` only grows; prune old ids if it ever gets big. Edits to the same item on two
// devices: `keep` wins; per-item timestamps if that matters.
export function startSync<T extends { updated?: number }>(
  get: () => T,
  replace: (d: T) => void,
  status: (s: Status, email?: string) => void,
  merge: (keep: T, add: T) => T, // `keep` wins where both have the same item
) {
  let timer = 0
  let seen = 0 // updated_at of the server copy this device last read or wrote
  const pull = async () => {
    if (!session) return status('off')
    status('syncing', session.user.email)
    const { data: row, error } = await sb.from('calendars').select('data, updated_at').maybeSingle()
    if (error) return status(failed(), session.user.email)
    const local = get()
    // First sync for this account on this device: the account's calendar wins, so a fresh
    // device never overwrites it with its starter data. After that, newest change wins.
    const first = localStorage.getItem(LINKED) !== session.user.id
    localStorage.setItem(LINKED, session.user.id)
    const remote = row ? Date.parse(row.updated_at) : 0
    seen = Math.max(seen, remote)
    // A device that was used before signing in keeps its own plans alongside the account's.
    if (row && first && local.updated) { replace(merge(row.data, local)); return void push() }
    if (row && (first || remote > (local.updated ?? 0))) replace({ ...row.data, updated: remote })
    else if (!row || (local.updated ?? 0) > remote) return void push()
    status('synced', session.user.email)
  }
  /** Uploads this device's calendar; true once the account has it. */
  const push = async (): Promise<boolean> => {
    if (!session) return false
    status('syncing', session.user.email)
    const { data: row, error: readError } = await sb.from('calendars').select('data, updated_at').maybeSingle()
    if (readError) { status(failed(), session.user.email); return false }
    let d = get()
    // Someone else wrote since we last looked: keep their additions too.
    if (row && Date.parse(row.updated_at) > seen) { d = { ...merge(d, row.data), updated: Date.now() }; replace(d) }
    const updated_at = new Date(d.updated ?? Date.now()).toISOString()
    const { error } = await sb.from('calendars').upsert({ data: d, updated_at })
    if (!error) seen = Date.parse(updated_at)
    status(error ? failed() : 'synced', session.user.email)
    return !error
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
    // Upload anything still waiting, then sign out. Throws, keeping everything, if the upload
    // fails, so nothing is wiped that the account doesn't have.
    signOut: async () => {
      clearTimeout(timer)
      if (!await push()) throw new Error('upload failed')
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
