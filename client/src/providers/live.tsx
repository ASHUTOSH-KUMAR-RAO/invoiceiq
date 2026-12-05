import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { API_BASE, refreshSession } from '@/lib/api'
import type { Doc, DocDetail, DocList } from '@/lib/documents'
import { tokenStore } from '@/lib/token'
import { toast } from 'sonner'
import { useAuth } from './auth'

/** Whether the live (Server-Sent Events) stream is connected. Pages poll only while it isn't. */
const LiveContext = createContext(false)
export const useLiveConnected = () => useContext(LiveContext)

function applyDoc(qc: QueryClient, doc: Doc) {
  let found = false
  qc.setQueriesData<InfiniteData<DocList>>({ queryKey: ['documents'] }, (old) => {
    if (!old) return old
    return {
      ...old,
      pages: old.pages.map((pg) => ({
        ...pg,
        items: pg.items.map((d) => {
          if (d.id !== doc.id) return d
          found = true
          return doc
        }),
      })),
    }
  })
  qc.setQueryData<DocDetail>(['document', doc.id], (old) => (old ? { ...old, ...doc } : old))
  // Unknown id (uploaded in another tab) or a status change that moves it between filters: refetch lists.
  if (!found || doc.status === 'OCR_DONE' || doc.status === 'FAILED') void qc.invalidateQueries({ queryKey: ['documents'] })
  if (doc.status === 'OCR_DONE') void qc.invalidateQueries({ queryKey: ['document', doc.id] })
}

/** An invoice changed (extracting, validated, edited elsewhere): refresh whatever shows it. */
function applyInvoice(qc: QueryClient, inv: { id: string }) {
  void qc.invalidateQueries({ queryKey: ['invoice', inv.id] })
  void qc.invalidateQueries({ queryKey: ['invoices'] })
  void qc.invalidateQueries({ queryKey: ['invoice-summary'] })
  void qc.invalidateQueries({ queryKey: ['inbox'] })
  void qc.invalidateQueries({ queryKey: ['vendor-list'] })
}

function handle(qc: QueryClient, event: string, data: string) {
  try {
    const doc = JSON.parse(data) as Doc
    if (event === 'document') applyDoc(qc, doc)
    if (event === 'invoice') applyInvoice(qc, doc)
    if (event === 'comment') void qc.invalidateQueries({ queryKey: ['comments', (JSON.parse(data) as { invoice_id: string }).invoice_id] })
    if (event === 'notification') {
      void qc.invalidateQueries({ queryKey: ['notifications'] })
      toast((JSON.parse(data) as { title: string }).title)
    }
    if (event === 'deleted') void qc.invalidateQueries({ queryKey: ['documents'] })
  } catch {
    /* ignore malformed frames */
  }
}

async function readStream(qc: QueryClient, signal: AbortSignal, onOpen: () => void) {
  let res = await fetch(`${API_BASE}/documents/stream`, { headers: { Authorization: `Bearer ${tokenStore.get()}`, Accept: 'text/event-stream' }, signal })
  if (res.status === 401) {
    await refreshSession()
    res = await fetch(`${API_BASE}/documents/stream`, { headers: { Authorization: `Bearer ${tokenStore.get()}`, Accept: 'text/event-stream' }, signal })
  }
  if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
  onOpen()
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buf += value
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const event = /^event: (.+)$/m.exec(frame)?.[1]
      const data = /^data: (.+)$/m.exec(frame)?.[1]
      if (event && data) handle(qc, event, data)
    }
  }
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const { status, me } = useAuth()
  const orgId = me?.active_organization.id
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    if (status !== 'authenticated' || !orgId) return
    const ctrl = new AbortController()
    let delay = 1000
    void (async () => {
      while (!ctrl.signal.aborted) {
        try {
          await readStream(qc, ctrl.signal, () => {
            setConnected(true)
            delay = 1000
          })
        } catch {
          /* dropped or refused: fall through to reconnect */
        }
        if (ctrl.signal.aborted) return
        setConnected(false)
        await new Promise((r) => setTimeout(r, delay))
        delay = Math.min(delay * 2, 15_000)
      }
    })()
    return () => {
      ctrl.abort()
      setConnected(false)
    }
  }, [status, orgId, qc])

  return <LiveContext.Provider value={connected}>{children}</LiveContext.Provider>
}
