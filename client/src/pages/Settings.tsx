import { Loader2, Mail, Plus, Scale, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ErrorBox, Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/documents'
import { formatRupees } from '@/lib/review'
import { useNotificationPrefs, useRules, useSaveRules, useSetNotificationPrefs, type Tier } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'

type Row = { max: string; approvals: string; admin: boolean }
const toRows = (t: Tier[]): Row[] => t.map((x) => ({ max: x.max_amount ? String(Number(x.max_amount)) : '', approvals: String(x.approvals), admin: x.require_admin }))

function validate(rows: Row[]): string | null {
  let prev = 0
  for (const [i, r] of rows.entries()) {
    if (!Number.isInteger(Number(r.approvals)) || Number(r.approvals) < 1 || Number(r.approvals) > 5) return `Tier ${i + 1}: approvals must be between 1 and 5.`
    if (i === rows.length - 1) break
    const n = Number(r.max)
    if (!r.max.trim() || !(n > 0)) return `Tier ${i + 1}: enter an amount limit above ₹0.`
    if (n <= prev) return `Tier ${i + 1}: the limit must be higher than the previous tier’s.`
    prev = n
  }
  return null
}

function Rules() {
  const { role } = useAuth()
  const q = useRules()
  const save = useSaveRules()
  const admin = role === 'ADMIN'
  const [rows, setRows] = useState<Row[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (q.data) setRows(toRows(q.data.tiers)) }, [q.data])
  const dirty = q.data ? JSON.stringify(rows) !== JSON.stringify(toRows(q.data.tiers)) : false
  const upd = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const submit = () => {
    const bad = validate(rows)
    setErr(bad)
    if (bad) return
    save.mutate(rows.map((r, i) => ({ max_amount: i === rows.length - 1 ? null : String(Number(r.max)), approvals: Number(r.approvals), require_admin: r.admin })), { onSuccess: () => toast.success('Approval rules saved'), onError: (e) => setErr(errorText(e)) })
  }
  return (
    <section aria-labelledby="rules-h" className="sheet p-5 md:p-6">
      <h2 id="rules-h" className="flex items-center gap-2 text-xl font-semibold"><Scale className="size-5" aria-hidden="true" /> Approval rules</h2>
      <p className="mt-1 text-sm text-muted-foreground">How many approvals an invoice needs, by amount. People who uploaded or reviewed an invoice can never approve it.{q.data?.is_default && ' These are the defaults; save to make them yours.'}</p>
      {q.isPending ? (
        <div role="status" aria-label="Loading rules" className="mt-5 space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
      ) : q.isError ? (
        <ErrorBox title="We couldn’t load the rules." detail={errorText(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <form className="mt-5 space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); submit() }}>
          {rows.map((r, i) => {
            const last = i === rows.length - 1
            const from = i === 0 ? 0 : Number(rows[i - 1].max) || 0
            return (
              <fieldset key={i} disabled={!admin} className="grid gap-3 rounded-md border p-4 sm:grid-cols-[1.4fr_1fr_auto_auto] sm:items-end">
                <legend className="px-1 text-sm font-semibold">Tier {i + 1}: {last ? `above ${formatRupees(String(from))}` : `${i === 0 ? 'up to' : `${formatRupees(String(from))} to`} ${r.max ? formatRupees(String(Number(r.max))) : '…'}`}</legend>
                <div>
                  <label htmlFor={`t-max-${i}`} className="mb-1 block text-sm font-medium">Up to (₹)</label>
                  {last ? <Input id={`t-max-${i}`} value="No limit" disabled readOnly /> : <Input id={`t-max-${i}`} inputMode="decimal" className="num" value={r.max} onChange={(e) => upd(i, { max: e.target.value })} />}
                </div>
                <div>
                  <label htmlFor={`t-n-${i}`} className="mb-1 block text-sm font-medium">Approvals needed</label>
                  <Select id={`t-n-${i}`} value={r.approvals} onChange={(e) => upd(i, { approvals: e.target.value })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
                </div>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-5 cursor-pointer accent-[var(--primary)]" checked={r.admin} onChange={(e) => upd(i, { admin: e.target.checked })} /> One must be an admin</label>
                {admin && rows.length > 1 && !last ? (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove tier ${i + 1}`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><Trash2 /></Button>
                ) : <span className="hidden sm:block sm:size-11" />}
              </fieldset>
            )
          })}
          {err && <p role="alert" className="text-sm font-medium text-destructive">{err}</p>}
          {admin ? (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="button" variant="outline" disabled={rows.length >= 6} onClick={() => setRows((r) => [...r.slice(0, -1), { max: '', approvals: '1', admin: false }, r[r.length - 1]])}><Plus /> Add a tier</Button>
              <Button type="submit" disabled={!dirty || save.isPending}>{save.isPending && <Loader2 className="animate-spin" />} Save rules</Button>
            </div>
          ) : <p className="text-sm text-muted-foreground">Only admins can change these rules.</p>}
        </form>
      )}
    </section>
  )
}

function EmailPrefs() {
  const q = useNotificationPrefs()
  const set = useSetNotificationPrefs()
  return (
    <section aria-labelledby="mail-h" className="sheet p-5 md:p-6">
      <h2 id="mail-h" className="flex items-center gap-2 text-xl font-semibold"><Mail className="size-5" aria-hidden="true" /> Email notifications</h2>
      <p className="mt-1 text-sm text-muted-foreground">Approval requests, rejections and mentions can also arrive by email. In-app notifications are always on.</p>
      {q.isPending ? <Skeleton className="mt-5 h-11 w-64" /> : q.isError ? <ErrorBox title="We couldn’t load your preference." onRetry={() => void q.refetch()} /> : (
        <div className="mt-5">
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
            <input type="checkbox" role="switch" className="size-5 cursor-pointer accent-[var(--primary)]" checked={q.data.email_enabled} disabled={set.isPending} onChange={(e) => set.mutate(e.target.checked, { onError: (x) => toast.error(errorText(x)) })} />
            Email me about approvals, rejections and mentions
          </label>
          {!q.data.email_available && <p role="note" className="mt-2 text-sm text-muted-foreground">Email isn’t set up on this server yet, so you’ll only get in-app notifications for now. Your choice is saved for when it is.</p>}
        </div>
      )}
    </section>
  )
}

export default function Settings() {
  return (
    <Page narrow>
      <PageHeader title="Settings" lead="Approval rules for the workspace and your own notification preferences." />
      <div className="mt-8 space-y-6"><Rules /><EmailPrefs /></div>
    </Page>
  )
}
