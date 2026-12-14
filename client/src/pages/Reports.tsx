import { AlertTriangle, Download, FileSpreadsheet, Loader2, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Card } from '@/components/dashboard/Panels'
import { EmptyBox, ErrorBox, Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/documents'
import { lastMonth, rupees, useGst, useGstDownload, type GstReport } from '@/lib/reports'
import { useAuth } from '@/providers/auth'

const sum = (...v: string[]) => v.reduce((a, x) => a + Number(x), 0)

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring" role="region" aria-label={caption} tabIndex={0}>
      <table className="w-full min-w-[34rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} scope="col" className={i === 0 ? 'py-2 pr-4 font-medium' : 'py-2 pl-4 text-right font-medium'}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={String(r[0])} className="border-b last:border-0">
              {r.map((c, i) => (i === 0 ? <th key={i} scope="row" className="py-2.5 pr-4 font-normal">{c}</th> : <td key={i} className="num py-2.5 pl-4 text-right">{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Report({ g }: { g: GstReport }) {
  const t = g.totals
  const itc = sum(t.cgst, t.sgst, t.igst, t.cess)
  return (
    <div className="mt-6 space-y-6">
      <ul aria-label="Input tax credit totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[['CGST', t.cgst], ['SGST', t.sgst], ['IGST', t.igst], ['Cess', t.cess]].map(([k, v]) => (
          <li key={k} className="sheet p-5"><span className="text-sm font-medium text-muted-foreground">{k}</span><strong className="num mt-1 block text-2xl font-semibold">{rupees(v)}</strong></li>
        ))}
        <li className="sheet border-primary p-5"><span className="text-sm font-medium text-muted-foreground">Total input tax credit</span><strong className="num mt-1 block text-2xl font-semibold">{rupees(itc)}</strong><span className="num text-xs text-muted-foreground">{t.count} {t.count === 1 ? 'invoice' : 'invoices'} · taxable {rupees(t.taxable)}</span></li>
      </ul>

      {g.excluded.length > 0 && (
        <section aria-labelledby="ex-h" className="sheet p-5 md:p-6" style={{ borderColor: 'var(--st-pending-fg)' }}>
          <h2 id="ex-h" className="flex items-center gap-2 text-xl font-semibold"><AlertTriangle className="size-5" aria-hidden="true" /> Excluded: GSTIN problems ({g.excluded.length})</h2>
          <p className="mt-1 text-sm text-muted-foreground">These invoices can’t support a credit claim until the vendor GSTIN is fixed, so they are left out of every total above.</p>
          <ul className="mt-4 divide-y">
            {g.excluded.map((e) => (
              <li key={e.invoice_id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                <a href={`/invoices/${e.invoice_id}`} className="min-w-0 truncate font-medium underline-offset-4 hover:underline">{e.vendor_name ?? 'Unknown vendor'} <span className="num font-normal text-muted-foreground">{e.invoice_number ?? ''}</span></a>
                <span className="text-muted-foreground">{e.reason}{e.vendor_gstin ? ` (${e.vendor_gstin})` : ''}</span>
                <span className="num">{e.total ? rupees(e.total) : '—'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Card id="vw-h" title="Vendor-wise" lead="Input tax credit per vendor GSTIN.">
        {g.vendors.length === 0 ? <p className="text-sm text-muted-foreground">No eligible invoices this month.</p> : (
          <Table caption="Vendor-wise input tax credit" head={['Vendor (GSTIN)', 'Invoices', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Cess']} rows={g.vendors.map((v) => [v.key, v.count, rupees(v.taxable), rupees(v.cgst), rupees(v.sgst), rupees(v.igst), rupees(v.cess)])} />
        )}
      </Card>
      <Card id="rw-h" title="Rate-wise" lead="Taxable value and tax by GST rate, from line items.">
        {g.rates.length === 0 ? <p className="text-sm text-muted-foreground">No eligible invoices this month.</p> : (
          <Table caption="Rate-wise input tax credit" head={['Tax rate', 'Taxable value', 'Tax']} rows={g.rates.map((r) => [r.rate, rupees(r.taxable), rupees(r.tax)])} />
        )}
      </Card>
    </div>
  )
}

export default function Reports() {
  const { me, role } = useAuth()
  const [month, setMonth] = useState(lastMonth())
  const reviewer = role === 'ADMIN' || role === 'APPROVER'
  const q = useGst(reviewer ? me?.active_organization.id : undefined, month)
  const dl = useGstDownload()
  const valid = /^\d{4}-\d{2}$/.test(month)
  if (!role) return null
  return (
    <Page>
      <PageHeader title="GST report" lead="Input tax credit for a month: approved and paid invoices with a valid vendor GSTIN." />
      {!reviewer ? (
        <div className="sheet mt-8"><EmptyBox icon={<ShieldAlert className="size-6" />} title="Reports are for approvers and admins">Ask an admin for access if you need the GST report.</EmptyBox></div>
      ) : (
        <>
          <div className="mt-8 flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="gst-month" className="mb-1 block text-sm font-medium">Month</label>
              <Input id="gst-month" type="month" value={month} max={new Date().toISOString().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="w-48" />
            </div>
            <Button type="button" disabled={!valid || dl.isPending || !q.data} onClick={() => dl.mutate(month, { onSuccess: () => toast.success('GST report downloaded'), onError: (e) => toast.error(errorText(e)) })}>
              {dl.isPending ? <Loader2 className="animate-spin" /> : <Download />} Download Excel
            </Button>
          </div>
          {!valid ? (
            <p role="alert" className="mt-4 text-sm font-medium text-destructive">Choose a month.</p>
          ) : q.isPending ? (
            <div role="status" aria-label="Loading GST report" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-28 w-full" />)}</div>
          ) : q.isError ? (
            <div className="sheet mt-6"><ErrorBox title="We couldn’t load the GST report." detail={errorText(q.error)} onRetry={() => void q.refetch()} /></div>
          ) : q.data.totals.count === 0 && q.data.excluded.length === 0 ? (
            <div className="sheet mt-6"><EmptyBox icon={<FileSpreadsheet className="size-6" />} title="No invoices for this month">Approved or paid invoices dated in the month appear here.</EmptyBox></div>
          ) : <Report g={q.data} />}
        </>
      )}
    </Page>
  )
}
