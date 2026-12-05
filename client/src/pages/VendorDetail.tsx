import { AnimatePresence } from 'framer-motion'
import { ArrowLeft, Loader2, Merge, Pencil } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { InvoiceRow } from '@/components/invoices/InvoiceList'
import { ErrorBox, Page } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api'
import { errorText } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { NO_FILTERS, useInvoices, useVendors } from '@/lib/invoices'
import { formatRupees } from '@/lib/review'
import { useVendor, useVendorActions, type VendorStats } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'

function EditDialog({ v, onClose }: { v: VendorStats; onClose: () => void }) {
  const a = useVendorActions(v.id)
  const [f, setF] = useState({ name: v.name, address: v.address ?? '', contact_email: v.contact_email ?? '', terms: v.payment_terms_days?.toString() ?? '' })
  const [err, setErr] = useState<Record<string, string>>({})
  const save = () => {
    const e: Record<string, string> = {}
    if (!f.name.trim()) e.name = 'A vendor needs a name.'
    if (f.contact_email && !/^\S+@\S+\.\S+$/.test(f.contact_email)) e.contact_email = 'Enter a valid email address.'
    if (f.terms && !(Number.isInteger(Number(f.terms)) && Number(f.terms) >= 0 && Number(f.terms) <= 365)) e.terms = 'Enter whole days between 0 and 365.'
    setErr(e)
    if (Object.keys(e).length) return
    a.update.mutate(
      { name: f.name.trim(), address: f.address.trim() || null, contact_email: f.contact_email.trim() || null, payment_terms_days: f.terms ? Number(f.terms) : null },
      { onSuccess: () => { toast.success('Vendor saved'); onClose() }, onError: (x) => setErr({ form: x instanceof ApiError ? x.message : 'Could not save.' }) },
    )
  }
  const row = (id: string, label: string, key: keyof typeof f, props: Record<string, unknown> = {}) => (
    <div>
      <label htmlFor={`ve-${id}`} className="mb-1 block text-sm font-medium">{label}</label>
      <Input id={`ve-${id}`} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} aria-invalid={err[id] ? true : undefined} aria-describedby={err[id] ? `ve-${id}-e` : undefined} {...props} />
      {err[id] && <p id={`ve-${id}-e`} className="mt-1 text-xs font-medium text-destructive">{err[id]}</p>}
    </div>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Edit vendor</DialogTitle>
        <DialogDescription>Payment terms are used to suggest a due date on this vendor’s invoices.</DialogDescription>
        <form className="mt-5 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); save() }}>
          {row('name', 'Name', 'name', { maxLength: 200, required: true })}
          {row('address', 'Address', 'address', { maxLength: 500 })}
          {row('contact_email', 'Contact email', 'contact_email', { type: 'email', inputMode: 'email' })}
          {row('terms', 'Payment terms (days)', 'terms', { inputMode: 'numeric', className: 'num' })}
          {err.form && <p role="alert" className="text-sm font-medium text-destructive">{err.form}</p>}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" disabled={a.update.isPending}>{a.update.isPending && <Loader2 className="animate-spin" />} Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function MergeDialog({ v, onClose }: { v: VendorStats; onClose: () => void }) {
  const { me } = useAuth()
  const others = useVendors(me?.active_organization.id)
  const a = useVendorActions(v.id)
  const navigate = useNavigate()
  const [into, setInto] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const target = others.data?.items.find((x) => x.id === into)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Merge into another vendor</DialogTitle>
        <DialogDescription>All of {v.name}’s invoices move to the vendor you pick, and {v.name} disappears from the list. Future invoices with its GSTIN go to the surviving vendor. This can’t be undone.</DialogDescription>
        <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); if (!into) return setErr('Pick the vendor to keep.'); a.merge.mutate(into, { onSuccess: () => { toast.success(`Merged into ${target?.name ?? 'vendor'}`); onClose(); navigate(`/vendors/${into}`, { replace: true }) }, onError: (x) => setErr(errorText(x)) }) }}>
          <div>
            <label htmlFor="merge-into" className="mb-1 block text-sm font-medium">Keep this vendor</label>
            <Select id="merge-into" value={into} onChange={(e) => setInto(e.target.value)} aria-invalid={err ? true : undefined}>
              <option value="">Choose a vendor…</option>
              {others.data?.items.filter((x) => x.id !== v.id).map((x) => <option key={x.id} value={x.id}>{x.name}{x.gstin ? ` (${x.gstin})` : ''}</option>)}
            </Select>
          </div>
          {err && <p role="alert" className="text-sm font-medium text-destructive">{err}</p>}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" disabled={a.merge.isPending}>{a.merge.isPending && <Loader2 className="animate-spin" />} Merge vendors</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function VendorDetail() {
  const { id } = useParams()
  const { me, role } = useAuth()
  const q = useVendor(id)
  const invoices = useInvoices(me?.active_organization.id, { ...NO_FILTERS, vendor: id ?? '' }, { limit: 10 })
  const [dlg, setDlg] = useState<'edit' | 'merge' | null>(null)
  const v = q.data
  const items = invoices.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <Page>
      <Button asChild variant="link"><Link to="/vendors"><ArrowLeft /> All vendors</Link></Button>
      {q.isPending ? (
        <div role="status" aria-label="Loading vendor" className="mt-4 space-y-3"><Skeleton className="h-10 w-2/3 max-w-md" /><Skeleton className="h-5 w-1/3" /><Skeleton className="h-32 w-full" /></div>
      ) : q.isError || !v ? (
        <div className="sheet mt-4">
          {q.error instanceof ApiError && q.error.status === 404 ? <ErrorBox title="Vendor not found" detail="It may have been merged into another vendor." /> : <ErrorBox title="We couldn’t load this vendor." detail={errorText(q.error)} onRetry={() => void q.refetch()} />}
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="break-words text-4xl font-semibold md:text-5xl">{v.name}</h1>
              <p className="num mt-2 text-muted-foreground">{v.gstin ?? 'No GSTIN'}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(role === 'ADMIN' || role === 'APPROVER') && <Button variant="outline" onClick={() => setDlg('edit')}><Pencil /> Edit</Button>}
              {role === 'ADMIN' && <Button variant="outline" onClick={() => setDlg('merge')}><Merge /> Merge</Button>}
            </div>
          </div>
          <dl className="sheet mt-6 grid gap-x-8 gap-y-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
            {([['Invoices', String(v.invoice_count)], ['Total spend', formatRupees(v.total_spend)], ['Last invoice', v.last_invoice_date ? formatDate(v.last_invoice_date) : '—'], ['Payment terms', v.payment_terms_days != null ? `${v.payment_terms_days} days` : 'Not set']] as const).map(([k, val]) => (
              <div key={k}><dt className="text-sm text-muted-foreground">{k}</dt><dd className="num text-xl font-semibold">{val}</dd></div>
            ))}
            <div className="sm:col-span-2"><dt className="text-sm text-muted-foreground">Address</dt><dd className="break-words">{v.address ?? '—'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-sm text-muted-foreground">Contact</dt><dd className="break-all">{v.contact_email ? <a className="underline underline-offset-4" href={`mailto:${v.contact_email}`}>{v.contact_email}</a> : '—'}</dd></div>
          </dl>
          <h2 className="mt-10 text-2xl font-semibold">Invoices</h2>
          <div className="sheet mt-4 overflow-hidden">
            {invoices.isPending ? (
              <div role="status" aria-label="Loading invoices" className="space-y-3 p-5"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
            ) : invoices.isError ? (
              <ErrorBox title="We couldn’t load the invoices." detail={errorText(invoices.error)} onRetry={() => void invoices.refetch()} />
            ) : items.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-muted-foreground">No invoices from this vendor yet.</p>
            ) : (
              <ul className="divide-y"><AnimatePresence initial={false}>{items.map((i) => <InvoiceRow key={i.id} inv={i} />)}</AnimatePresence></ul>
            )}
            {invoices.hasNextPage && <div className="border-t p-4 text-center"><Button variant="outline" disabled={invoices.isFetchingNextPage} onClick={() => void invoices.fetchNextPage()}>Load more</Button></div>}
          </div>
          {dlg === 'edit' && <EditDialog v={v} onClose={() => setDlg(null)} />}
          {dlg === 'merge' && <MergeDialog v={v} onClose={() => setDlg(null)} />}
        </>
      )}
    </Page>
  )
}
