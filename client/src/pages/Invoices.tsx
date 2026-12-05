import { MotionConfig } from 'framer-motion'
import { DocumentList } from '@/components/documents/DocumentList'
import { UploadZone } from '@/components/documents/UploadZone'

export default function Invoices() {
  return (
    // reducedMotion="never": progress and list motion is part of the experience here.
    <MotionConfig reducedMotion="never">
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-12 md:px-8 md:pt-16">
        <h1 className="text-4xl font-semibold md:text-5xl">Invoices</h1>
        <p className="mt-2 text-muted-foreground">Upload invoices and watch them get read. Text is extracted automatically.</p>
        <div className="mt-8">
          <UploadZone />
        </div>
        <div className="mt-12">
          <DocumentList />
        </div>
      </section>
    </MotionConfig>
  )
}
