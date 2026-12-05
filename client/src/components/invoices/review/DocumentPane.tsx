import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useBlobUrl } from '@/lib/documents'
import { FIELD_LABEL, type InvoiceDetail } from '@/lib/invoices'
import { LOW, type FieldName } from '@/lib/review'
import { cn } from '@/lib/utils'

const ZOOMS = [1, 1.5, 2, 3]

/** The page image with a clickable box over every extracted value that could be located. */
export function DocumentPane({ inv, active, onPick }: { inv: InvoiceDetail; active: FieldName | null; onPick: (f: FieldName) => void }) {
  const [index, setIndex] = useState(0)
  const [zoomIdx, setZoomIdx] = useState(0)
  const boxRefs = useRef(new Map<string, HTMLDivElement>())
  const page = inv.pages[index] ?? inv.pages[0]
  const img = useBlobUrl(page ? `/documents/${inv.id}/pages/${page.page_number}/image` : null)
  const zoom = ZOOMS[zoomIdx]

  const boxes = (Object.entries(inv.field_meta) as [FieldName, NonNullable<InvoiceDetail['field_meta'][FieldName]>][]).filter(
    ([, m]) => m.bbox && m.page === page?.page_number,
  )

  // Selecting a field jumps to its page, then scrolls the box into the middle of the viewer.
  useEffect(() => {
    if (!active) return
    const m = inv.field_meta[active]
    if (!m?.bbox || m.page == null) return
    const target = inv.pages.findIndex((p) => p.page_number === m.page)
    if (target >= 0 && target !== index) setIndex(target)
    requestAnimationFrame(() => boxRefs.current.get(active)?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }))
  }, [active, inv.field_meta, inv.pages, index])

  if (!page) return <p className="sheet p-6 text-sm text-muted-foreground">This document has no pages to show.</p>
  return (
    <div className="sheet overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={index === 0} onClick={() => setIndex(index - 1)}>
          <ChevronLeft />
        </Button>
        <span className="num min-w-24 text-center text-sm" aria-live="polite">
          Page {page.page_number} of {inv.pages.length}
        </span>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={index === inv.pages.length - 1} onClick={() => setIndex(index + 1)}>
          <ChevronRight />
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Zoom out" disabled={zoomIdx === 0} onClick={() => setZoomIdx(zoomIdx - 1)}>
            <ZoomOut />
          </Button>
          <span className="num w-12 text-center text-sm">{Math.round(zoom * 100)}%</span>
          <Button variant="outline" size="icon" aria-label="Zoom in" disabled={zoomIdx === ZOOMS.length - 1} onClick={() => setZoomIdx(zoomIdx + 1)}>
            <ZoomIn />
          </Button>
        </div>
      </div>
      <div tabIndex={0} role="region" aria-label={`Page ${page.page_number} of the invoice, with highlighted fields`} className="max-h-[70dvh] overflow-auto bg-muted p-3 lg:max-h-[calc(100dvh-14rem)]">
        <div className="relative mx-auto" style={{ width: `${zoom * 100}%`, aspectRatio: `${page.width} / ${page.height}` }}>
          {img.url ? (
            <img src={img.url} alt={`Invoice page ${page.page_number}`} className="absolute inset-0 size-full rounded-sm bg-white shadow-md" draggable={false} />
          ) : img.failed ? (
            <p role="alert" className="p-6 text-center text-sm text-destructive">Couldn’t load this page preview.</p>
          ) : (
            <Skeleton className="absolute inset-0" role="status" aria-label="Loading page preview" />
          )}
          {img.url &&
            boxes.map(([name, m]) => {
              const [x0, y0, x1, y1] = m.bbox as [number, number, number, number]
              const on = name === active
              const low = m.source !== 'USER' && m.confidence < LOW
              return (
                <div
                  key={name}
                  ref={(el) => {
                    if (el) boxRefs.current.set(name, el)
                    else boxRefs.current.delete(name)
                  }}
                  data-field-box={name}
                  // A pointer shortcut only: keyboard and screen-reader users reach the same field from the form.
                  aria-hidden="true"
                  title={FIELD_LABEL[name]}
                  data-active={on}
                  onClick={() => onPick(name)}
                  className={cn(
                    'absolute cursor-pointer rounded-[3px] border-2 transition-[background-color,box-shadow,border-color] duration-200',
                    on ? 'z-10 border-primary bg-primary/25 shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_30%,transparent)]' : low ? 'border-dashed border-[color:var(--st-pending-fg)] bg-[color:var(--st-pending-bg)]/50' : 'border-primary/50 bg-primary/5 hover:bg-primary/20',
                  )}
                  style={{ left: `${x0 * 100 - 0.3}%`, top: `${y0 * 100 - 0.2}%`, width: `${(x1 - x0) * 100 + 0.6}%`, height: `${(y1 - y0) * 100 + 0.4}%` }}
                />
              )
            })}
        </div>
      </div>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        {boxes.length} highlighted on this page. Click a box to edit its field; dashed boxes need a check.
      </p>
    </div>
  )
}
