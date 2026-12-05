import { MotionConfig } from 'framer-motion'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { DocumentStage } from '@/components/documents/DocumentStage'
import { ReviewScreen } from '@/components/invoices/review/ReviewScreen'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api'
import { errorText } from '@/lib/documents'
import { useInvoice } from '@/lib/invoices'
import { useLiveConnected } from '@/providers/live'

export default function InvoiceDetail() {
  const { id } = useParams()
  const connected = useLiveConnected()
  const q = useInvoice(id, !connected)

  // No invoice record yet (still being read, failed to read, or older than field extraction).
  if (q.isError && q.error instanceof ApiError && q.error.status === 404 && id) return <DocumentStage id={id} />

  return (
    // reducedMotion="never": highlight and list motion is part of the experience here.
    <MotionConfig reducedMotion="never">
      <section className="mx-auto max-w-[96rem] px-4 pb-20 pt-8 md:px-8 md:pt-10">
        <Button asChild variant="link" className="mb-4 px-0">
          <Link to="/invoices">
            <ArrowLeft /> Invoices
          </Link>
        </Button>
        {q.isError ? (
          <div role="alert" className="mx-auto max-w-xl py-12 text-center">
            <h1 className="text-3xl font-semibold">We couldn’t load this invoice</h1>
            <p className="mt-2 text-muted-foreground">{errorText(q.error)}</p>
            <Button className="mt-6" variant="outline" onClick={() => void q.refetch()}>
              <RotateCcw /> Try again
            </Button>
          </div>
        ) : !q.data ? (
          <div className="space-y-4" role="status" aria-label="Loading invoice">
            <Skeleton className="h-10 w-2/3 max-w-lg" />
            <Skeleton className="h-5 w-1/2 max-w-sm" />
            <div className="grid gap-6 pt-4 lg:grid-cols-2">
              <Skeleton className="h-[32rem]" />
              <Skeleton className="h-[32rem]" />
            </div>
          </div>
        ) : (
          <ReviewScreen inv={q.data} />
        )}
      </section>
    </MotionConfig>
  )
}
