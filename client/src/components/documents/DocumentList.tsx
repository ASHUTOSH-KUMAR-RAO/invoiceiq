import { AnimatePresence, motion } from 'framer-motion'
import { FileText, Inbox, Loader2, RotateCcw, Search, SearchX, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText, formatBytes, friendlyError, isActive, useBlobUrl, useDocumentActions, useDocuments, type Doc, type DocStatus, type ListFilters } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuth } from '@/providers/auth'
import { useLiveConnected } from '@/providers/live'
import { DocStatusBadge, ProgressBar } from './status'

export function Thumb({ doc, className }: { doc: Pick<Doc, 'id' | 'has_thumbnail'>; className?: string }) {
  const { url } = useBlobUrl(doc.has_thumbnail ? `/documents/${doc.id}/thumbnail` : null)
  return (
    <div className={cn('grid shrink-0 place-items-center overflow-hidden rounded-md border bg-muted text-muted-foreground', className)}>
      {url ? <img src={url} alt="" className="size-full object-cover object-top" /> : <FileText className="size-6" aria-hidden="true" />}
    </div>
  )
}

export function useCanDelete() {
  const { me, role } = useAuth()
  return (d: Doc) => role === 'ADMIN' || d.uploaded_by?.id === me?.user.id
}

export function DocRow({ doc, onDelete, canDelete }: { doc: Doc; onDelete: (d: Doc) => void; canDelete: boolean }) {
  const { retry } = useDocumentActions()
  const active = isActive(doc.status)
  return (
    <motion.li layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 md:px-5">
      <Thumb doc={doc} className="h-20 w-16" />
      <div className="min-w-0 flex-1 basis-48">
        <Link to={`/invoices/${doc.id}`} className="block truncate font-medium underline-offset-4 hover:underline">
          {doc.original_filename}
        </Link>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="truncate">{doc.uploaded_by?.name ?? 'Former member'}</span>
          <span aria-hidden="true">·</span>
          <time dateTime={doc.created_at} className="num">
            {formatDate(doc.created_at)}
          </time>
          <span aria-hidden="true">·</span>
          <span className="num">{formatBytes(doc.size_bytes)}</span>
          <span aria-hidden="true">·</span>
          <span className="num">
            {doc.page_count} {doc.page_count === 1 ? 'page' : 'pages'}
          </span>
        </p>
        {active ? (
          <div className="mt-3 max-w-md">
            <ProgressBar value={doc.progress} label={`${doc.stage ?? 'Processing'} ${doc.original_filename}`} active={doc.status === 'PROCESSING'} />
            <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
              {doc.stage ?? 'Queued'} · <span className="num">{doc.progress}%</span>
            </p>
          </div>
        ) : doc.status === 'FAILED' ? (
          <p className="mt-2 text-sm font-medium text-destructive">{friendlyError(doc.error_code, doc.error_message)}</p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <DocStatusBadge status={doc.status} />
        {doc.status === 'FAILED' && (
          <Button
            variant="outline"
            size="sm"
            disabled={retry.isPending}
            onClick={() => retry.mutate(doc.id, { onSuccess: () => toast.success('Queued again'), onError: (e) => toast.error(errorText(e)) })}
          >
            {retry.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Retry
          </Button>
        )}
        {canDelete && (
          <Button variant="ghost" size="icon" aria-label={`Delete ${doc.original_filename}`} onClick={() => onDelete(doc)}>
            <Trash2 />
          </Button>
        )}
      </div>
    </motion.li>
  )
}

export function DeleteDialog({ doc, onClose, onDeleted }: { doc: Doc | null; onClose: () => void; onDeleted?: () => void }) {
  const { remove } = useDocumentActions()
  return (
    <Dialog open={!!doc} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Delete this invoice?</DialogTitle>
        <DialogDescription>
          “{doc?.original_filename}” will be removed from your workspace. This can’t be undone from the app.
        </DialogDescription>
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <DialogClose asChild>
            <Button variant="outline">Keep it</Button>
          </DialogClose>
          <Button
            disabled={remove.isPending}
            className="bg-destructive text-background hover:bg-destructive/90"
            onClick={() =>
              doc &&
              remove.mutate(doc.id, {
                onSuccess: () => {
                  toast.success('Invoice deleted')
                  onClose()
                  onDeleted?.()
                },
                onError: (e) => {
                  toast.error(errorText(e))
                  onClose()
                },
              })
            }
          >
            {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const FILTERS: { value: DocStatus | 'ALL'; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'QUEUED', label: 'Queued' },
  { value: 'PROCESSING', label: 'Processing' },
  { value: 'OCR_DONE', label: 'Text ready' },
  { value: 'FAILED', label: 'Failed' },
]

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="divide-y" role="status" aria-label="Loading invoices">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="h-20 w-16" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-2/3 max-w-xs" />
            <Skeleton className="h-4 w-1/2 max-w-sm" />
          </div>
          <Skeleton className="h-7 w-24" />
        </div>
      ))}
    </div>
  )
}

export function DocumentList() {
  const { me } = useAuth()
  const orgId = me?.active_organization.id
  const connected = useLiveConnected()
  const canDelete = useCanDelete()
  const [status, setStatus] = useState<DocStatus | 'ALL'>('ALL')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [deleting, setDeleting] = useState<Doc | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setQ(search), 300)
    return () => clearTimeout(t)
  }, [search])

  const filters: ListFilters = { status, q }
  const list = useDocuments(orgId, filters, { poll: !connected })
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const filtered = status !== 'ALL' || q.trim() !== ''

  return (
    <section aria-labelledby="docs-heading">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="docs-heading" className="text-2xl font-semibold">
          Documents
        </h2>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="doc-search" className="sr-only">
            Search by filename
          </label>
          <Input id="doc-search" type="search" placeholder="Search by filename" className="pl-10" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div role="group" aria-label="Filter by status" className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={status === f.value}
            onClick={() => setStatus(f.value)}
            className={cn(
              'h-11 rounded-md border px-4 text-sm font-medium transition-colors',
              status === f.value ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card/60 hover:bg-muted',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="sheet mt-5 overflow-hidden">
        {list.isPending ? (
          <ListSkeleton />
        ) : list.isError ? (
          <div role="alert" className="p-8 text-center">
            <p className="font-medium">We couldn’t load your invoices.</p>
            <p className="mt-1 text-sm text-muted-foreground">{errorText(list.error)}</p>
            <Button className="mt-4" variant="outline" onClick={() => void list.refetch()}>
              <RotateCcw /> Try again
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <div className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">{filtered ? <SearchX aria-hidden="true" /> : <Inbox aria-hidden="true" />}</div>
            <p className="font-display text-xl font-semibold">{filtered ? 'No matching invoices' : 'No invoices yet'}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{filtered ? 'Try a different search or status filter.' : 'Upload your first invoice above. Text is read automatically in a few seconds.'}</p>
            {filtered && (
              <Button variant="outline" className="mt-2" onClick={() => { setStatus('ALL'); setSearch('') }}>
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y">
            <AnimatePresence initial={false}>
              {items.map((d) => (
                <DocRow key={d.id} doc={d} canDelete={canDelete(d)} onDelete={setDeleting} />
              ))}
            </AnimatePresence>
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t p-4 text-center">
            <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {list.isFetchingNextPage && <Loader2 className="animate-spin" />} Load more
            </Button>
          </div>
        )}
      </div>
      <DeleteDialog doc={deleting} onClose={() => setDeleting(null)} />
    </section>
  )
}
