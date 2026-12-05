/** Access token lives in memory only: it never touches localStorage or cookies. */
let token: string | null = null

export const tokenStore = {
  get: () => token,
  set: (t: string | null) => {
    token = t
  },
}

/** Non-sensitive hint so anonymous visitors don't fire a pointless (401) refresh on every load. */
const HINT = 'invoiceiq-has-session'
export const sessionHint = {
  has: () => {
    try {
      return localStorage.getItem(HINT) === '1'
    } catch {
      return false
    }
  },
  set: (on: boolean) => {
    try {
      if (on) localStorage.setItem(HINT, '1')
      else localStorage.removeItem(HINT)
    } catch {
      /* storage unavailable: worst case an extra refresh call */
    }
  },
}
