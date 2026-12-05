import { AnimatePresence, motion } from 'framer-motion'
import { Building2, Loader2, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyBox, ErrorBox, Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { formatRupees } from '@/lib/review'
import { useVendorList, type VendorSort } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'

export default function Vendors() {
  const { me } = useAuth()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<VendorSort>('name')
  useEffect(() => {
    const t = setTimeout(() => setQ(search), 300)
    return () => clearTimeout(t)
  }, [search])
  const list = useVendorList(me?.active_organization.id, q, sort)
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const total = list.data?.pages[0]?.total ?? 0
  return (
    <Page>
      <PageHeader title="Vendors" lead="Who you buy from: what they’ve billed, what’s been approved or paid, and their payment terms. Spend counts approved and paid invoices." />
      <div className="mt-8 flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="v-search" className="sr-only">Search vendors by name or GSTIN</label>
          <Input id="v-search" type="search" placeholder="Name or GSTIN" className="pl-10" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="w-full sm:w-56">
          <label htmlFor="v-sort" className="sr-only">Sort vendors</label>
          <Select id="v-sort" value={sort} onChange={(e) => setSort(e.target.value as VendorSort)}>
            <option value="name">Name, A to Z</option>
            <option value="spend">Highest spend</option>
            <option value="recent">Most recent invoice</option>
          </Select>
        </div>
        {!list.isPending && !list.isError && <p className="num ml-auto text-sm text-muted-foreground" role="status">{total} {total === 1 ? 'vendor' : 'vendors'}</p>}
      </div>
      <div className="sheet mt-5 overflow-hidden">
        {list.isPending ? (
          <div className="divide-y" role="status" aria-label="Loading vendors">{[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-4 px-5 py-4"><div className="flex-1 space-y-2"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-1/3" /></div><Skeleton className="h-7 w-24" /></div>)}</div>
        ) : list.isError ? (
          <ErrorBox title="We couldn’t load your vendors." detail={errorText(list.error)} onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyBox icon={<Building2 />} title={q ? 'No matching vendors' : 'No vendors yet'}>{q ? 'Try a different name or GSTIN.' : 'Vendors are created automatically from the invoices you upload.'}</EmptyBox>
        ) : (
          <ul className="divide-y">
            <AnimatePresence initial={false}>
              {items.map((v) => (
                <motion.li key={v.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 md:px-5">
                  <div className="min-w-0 flex-1 basis-56">
                    <Link to={`/vendors/${v.id}`} className="block truncate font-medium underline-offset-4 hover:underline">{v.name}</Link>
                    <p className="num mt-0.5 truncate text-sm text-muted-foreground">{v.gstin ?? 'No GSTIN'}{v.payment_terms_days != null && ` · net ${v.payment_terms_days} days`}</p>
                  </div>
                  <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
                    <div><dt className="text-xs text-muted-foreground">Invoices</dt><dd className="num font-medium">{v.invoice_count}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Total spend</dt><dd className="num font-semibold">{formatRupees(v.total_spend)}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Last invoice</dt><dd className="num font-medium">{v.last_invoice_date ? formatDate(v.last_invoice_date) : '—'}</dd></div>
                  </dl>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t p-4 text-center">
            <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage && <Loader2 className="animate-spin" />} Load more</Button>
          </div>
        )}
      </div>
    </Page>
  )
}
