import { MotionConfig } from 'framer-motion'
import { ArrowLeft, Download, Gauge, Loader2, RotateCcw, ScanText, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DeleteDialog, useCanDelete } from '@/components/documents/DocumentList'
import { ENGINE_LABEL, PageViewer } from '@/components/documents/PageViewer'
import { DocStatusBadge, ProgressBar } from '@/components/documents/status'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api'
import { downloadOriginal, errorText, formatBytes, friendlyError, isActive, useDocument, useDocumentActions } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { useLiveConnected } from '@/providers/live'
import { send } from '@/lib/api'
import { useQueryClient } from '@tanstack/react-query'

/** A document that has no extracted invoice (yet): reading progress, failures, and the plain page viewer. */
export function DocumentStage({ id }: { id: string }) {
  const navigate = useNavigate()
  const connected = useLiveConnected()
  const q = useDocument(id, !connected)
  const canDelete = useCanDelete()
  const { retry } = useDocumentActions()
  const [deleting, setDeleting] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const qc = useQueryClient()
  const doc = q.data

  if (q.isError) {
    const missing = q.error instanceof ApiError && q.error.status === 404
    return (
      <section className="mx-auto max-w-3xl px-5 py-20 text-center md:px-8">
        <h1 className="text-3xl font-semibold">{missing ? 'Invoice not found' : 'We couldn’t load this invoice'}</h1>
        <p className="mt-2 text-muted-foreground">{missing ? 'It may have been deleted, or it belongs to another workspace.' : errorText(q.error)}</p>
        <div className="mt-6 flex justify-center gap-3">
          {!missing && (
            <Button variant="outline" onClick={() => void q.refetch()}>
              <RotateCcw /> Try again
            </Button>
          )}
          <Button asChild>
            <Link to="/invoices">Back to invoices</Link>
          </Button>
        </div>
      </section>
    )
  }

  return (
    <MotionConfig reducedMotion="never">
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-10 md:px-8 md:pt-14">
        <Button asChild variant="link" className="mb-4 px-0">
          <Link to="/invoices">
            <ArrowLeft /> Invoices
          </Link>
        </Button>

        {!doc ? (
          <div className="space-y-4" role="status" aria-label="Loading invoice">
            <Skeleton className="h-10 w-2/3 max-w-lg" />
            <Skeleton className="h-5 w-1/2 max-w-sm" />
            <Skeleton className="mt-6 h-96 w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="break-words text-3xl font-semibold md:text-4xl">{doc.original_filename}</h1>
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  <span>{doc.uploaded_by?.name ?? 'Former member'}</span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={doc.created_at} className="num">{formatDate(doc.created_at)}</time>
                  <span aria-hidden="true">·</span>
                  <span className="num">{formatBytes(doc.size_bytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="num">{doc.page_count} {doc.page_count === 1 ? 'page' : 'pages'}</span>
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <DocStatusBadge status={doc.status} />
                  {doc.ocr_engine && (
                    <span className="inline-flex items-center gap-1.5 rounded-sm border bg-card px-2.5 py-1 text-xs font-semibold">
                      <ScanText className="size-3.5" aria-hidden="true" /> {ENGINE_LABEL[doc.ocr_engine]}
                    </span>
                  )}
                  {doc.ocr_confidence != null && (
                    <span className="inline-flex items-center gap-1.5 rounded-sm border bg-card px-2.5 py-1 text-xs font-semibold">
                      <Gauge className="size-3.5" aria-hidden="true" /> <span className="num">{Math.round(doc.ocr_confidence)}%</span> confidence
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={downloading}
                  onClick={() => {
                    setDownloading(true)
                    downloadOriginal(doc)
                      .catch((e: unknown) => toast.error(errorText(e)))
                      .finally(() => setDownloading(false))
                  }}
                >
                  {downloading ? <Loader2 className="animate-spin" /> : <Download />} Download original
                </Button>
                {canDelete(doc) && (
                  <Button variant="ghost" onClick={() => setDeleting(true)}>
                    <Trash2 /> Delete
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-8">
              {isActive(doc.status) ? (
                <div className="sheet p-6 md:p-8">
                  <h2 className="text-xl font-semibold">{doc.status === 'QUEUED' ? 'Waiting in line' : (doc.stage ?? 'Processing')}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">This page updates by itself when reading is done.</p>
                  <ProgressBar className="mt-5" value={doc.progress} label={`${doc.stage ?? 'Queued'} ${doc.original_filename}`} active={doc.status === 'PROCESSING'} />
                  <p className="num mt-2 text-sm text-muted-foreground" aria-live="polite">{doc.progress}%</p>
                </div>
              ) : doc.status === 'FAILED' ? (
                <div role="alert" className="sheet p-6 md:p-8">
                  <h2 className="text-xl font-semibold">We couldn’t read this file</h2>
                  <p className="mt-2 text-destructive">{friendlyError(doc.error_code, doc.error_message)}</p>
                  <Button className="mt-5" disabled={retry.isPending} onClick={() => retry.mutate(doc.id, { onSuccess: () => toast.success('Queued again'), onError: (e) => toast.error(errorText(e)) })}>
                    {retry.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Retry
                  </Button>
                </div>
              ) : doc.pages.length ? (
                <>
                  <div className="sheet mb-6 flex flex-wrap items-center justify-between gap-4 p-5">
                    <div>
                      <h2 className="text-lg font-semibold">Fields haven’t been extracted yet</h2>
                      <p className="text-sm text-muted-foreground">This file was read before field extraction existed. Extract its fields to review them.</p>
                    </div>
                    <Button
                      disabled={extracting}
                      onClick={() => {
                        setExtracting(true)
                        send('post', `/invoices/${doc.id}/re-extract`)
                          .then(() => qc.invalidateQueries({ queryKey: ['invoice', doc.id] }))
                          .catch((e: unknown) => toast.error(errorText(e)))
                          .finally(() => setExtracting(false))
                      }}
                    >
                      {extracting ? <Loader2 className="animate-spin" /> : <ScanText />} Extract fields
                    </Button>
                  </div>
                  <PageViewer key={doc.id} docId={doc.id} pages={doc.pages} />
                </>
              ) : null}
            </div>
            <DeleteDialog doc={deleting ? doc : null} onClose={() => setDeleting(false)} onDeleted={() => navigate('/invoices', { replace: true })} />
          </>
        )}
      </section>
    </MotionConfig>
  )
}
