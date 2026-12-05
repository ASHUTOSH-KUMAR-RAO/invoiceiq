import { MotionConfig } from 'framer-motion'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DeleteDialog, DocRow, useCanDelete } from '@/components/documents/DocumentList'
import { UploadZone } from '@/components/documents/UploadZone'
import { InvoiceList } from '@/components/invoices/InvoiceList'
import { useDocuments, type Doc } from '@/lib/documents'
import type { InvoiceStatus } from '@/lib/invoices'
import { useAuth } from '@/providers/auth'
import { useLiveConnected } from '@/providers/live'

/** Files still being read (or that failed to be read). Once read they continue as invoices below. */
function InProgress() {
  const { me } = useAuth()
  const connected = useLiveConnected()
  const canDelete = useCanDelete()
  const [deleting, setDeleting] = useState<Doc | null>(null)
  const docs = useDocuments(me?.active_organization.id, { status: 'ALL', q: '' }, { limit: 20, poll: !connected })
  const items = (docs.data?.pages[0]?.items ?? []).filter((d) => d.status !== 'OCR_DONE')
  if (items.length === 0) return null
  return (
    <section aria-labelledby="progress-h" className="mt-10">
      <h2 id="progress-h" className="text-2xl font-semibold">
        Being read
      </h2>
      <ul className="sheet mt-4 divide-y overflow-hidden">
        {items.map((d) => (
          <DocRow key={d.id} doc={d} canDelete={canDelete(d)} onDelete={setDeleting} />
        ))}
      </ul>
      <DeleteDialog doc={deleting} onClose={() => setDeleting(null)} />
    </section>
  )
}

const VALID = ['EXTRACTING', 'NEEDS_REVIEW', 'READY_FOR_APPROVAL', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'REJECTED', 'ON_HOLD', 'FAILED']

export default function Invoices() {
  const [params] = useSearchParams()
  const s = params.get('status')
  const status = s && VALID.includes(s) ? (s as InvoiceStatus) : 'ALL'
  return (
    // reducedMotion="never": progress and list motion is part of the experience here.
    <MotionConfig reducedMotion="never">
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-12 md:px-8 md:pt-16">
        <h1 className="text-4xl font-semibold md:text-5xl">Invoices</h1>
        <p className="mt-2 text-muted-foreground">Upload invoices. Fields are read, checked against GST rules, and queued for your review.</p>
        <div className="mt-8">
          <UploadZone />
        </div>
        <InProgress />
        <div className="mt-12">
          <InvoiceList initialStatus={status} />
        </div>
      </section>
    </MotionConfig>
  )
}
