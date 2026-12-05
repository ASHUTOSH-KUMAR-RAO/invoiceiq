import { ChevronLeft, ChevronRight, ScanText, ScanLine, ZoomIn, ZoomOut } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useBlobUrl, type DocPage } from '@/lib/documents'
import { cn } from '@/lib/utils'

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3]
export const ENGINE_LABEL = { PDF_TEXT: 'Digital PDF text', TESSERACT: 'Tesseract OCR' } as const

const tone = (c: number) => (c >= 85 ? 'border-primary bg-primary/15' : c >= 60 ? 'border-[color:var(--st-pending-fg)] bg-[color:var(--st-pending-bg)]/60' : 'border-destructive bg-destructive/15')

export function PageViewer({ docId, pages }: { docId: string; pages: DocPage[] }) {
  const [index, setIndex] = useState(0)
  const [zoomIdx, setZoomIdx] = useState(2)
  const [boxes, setBoxes] = useState(false)
  const page = pages[index]
  const zoom = ZOOMS[zoomIdx]
  const img = useBlobUrl(`/documents/${docId}/pages/${page.page_number}/image`)

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
      <div className="sheet overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <Button variant="outline" size="icon" aria-label="Previous page" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            <ChevronLeft />
          </Button>
          <label htmlFor="page-select" className="sr-only">
            Go to page
          </label>
          <Select id="page-select" value={index} onChange={(e) => setIndex(Number(e.target.value))} className="w-36">
            {pages.map((p, i) => (
              <option key={p.page_number} value={i}>
                Page {p.page_number} of {pages.length}
              </option>
            ))}
          </Select>
          <Button variant="outline" size="icon" aria-label="Next page" disabled={index === pages.length - 1} onClick={() => setIndex(index + 1)}>
            <ChevronRight />
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Zoom out" disabled={zoomIdx === 0} onClick={() => setZoomIdx(zoomIdx - 1)}>
              <ZoomOut />
            </Button>
            <span className="num w-12 text-center text-sm" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <Button variant="outline" size="icon" aria-label="Zoom in" disabled={zoomIdx === ZOOMS.length - 1} onClick={() => setZoomIdx(zoomIdx + 1)}>
              <ZoomIn />
            </Button>
            <Button variant={boxes ? 'default' : 'outline'} aria-pressed={boxes} onClick={() => setBoxes(!boxes)}>
              <ScanLine /> Word boxes
            </Button>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label={`Page ${page.page_number} preview`} className="max-h-[75vh] overflow-auto bg-muted p-3">
          <div className="relative mx-auto" style={{ width: `${zoom * 100}%`, aspectRatio: `${page.width} / ${page.height}` }}>
            {img.url ? (
              <img src={img.url} alt={`Invoice page ${page.page_number}`} className="absolute inset-0 size-full rounded-sm bg-white shadow-md" draggable={false} />
            ) : img.failed ? (
              <p role="alert" className="p-6 text-center text-sm text-destructive">Couldn’t load this page preview.</p>
            ) : (
              <Skeleton className="absolute inset-0" role="status" aria-label="Loading page preview" />
            )}
            {boxes &&
              img.url &&
              page.words.map((w, i) => (
                <span
                  key={i}
                  title={`${w.text} · ${Math.round(w.confidence)}%`}
                  className={cn('absolute rounded-[2px] border transition-colors hover:bg-primary/40', tone(w.confidence))}
                  style={{ left: `${w.bbox[0] * 100}%`, top: `${w.bbox[1] * 100}%`, width: `${(w.bbox[2] - w.bbox[0]) * 100}%`, height: `${(w.bbox[3] - w.bbox[1]) * 100}%` }}
                />
              ))}
          </div>
        </div>
        {boxes && (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2 text-xs text-muted-foreground">
            {page.words.length} words ·
            <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-sm border border-primary bg-primary/15" /> sure</span>
            <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-sm border border-[color:var(--st-pending-fg)] bg-[color:var(--st-pending-bg)]" /> unsure</span>
            <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-sm border border-destructive bg-destructive/15" /> low confidence</span>
          </p>
        )}
      </div>

      <div className="sheet overflow-hidden">
        <div className="border-b px-4 py-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ScanText className="size-5" aria-hidden="true" /> Text on page {page.page_number}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {ENGINE_LABEL[page.engine]}
            {page.confidence != null && <> · <span className="num">{Math.round(page.confidence)}%</span> confidence</>} · temporary view until field extraction arrives
          </p>
        </div>
        {page.text.trim() ? (
          <pre tabIndex={0} aria-label={`Extracted text, page ${page.page_number}`} className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-sm leading-relaxed">
            {page.text}
          </pre>
        ) : (
          <p className="p-6 text-sm text-muted-foreground">No text was found on this page.</p>
        )}
      </div>
    </div>
  )
}
