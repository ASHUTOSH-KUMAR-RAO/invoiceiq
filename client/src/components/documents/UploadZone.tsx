import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Camera, FileUp, Loader2, UploadCloud, X } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { ACCEPT, MAX_UPLOAD_MB, errorText, friendlyError, formatBytes, precheck, uploadFile, type Doc } from '@/lib/documents'
import { useQueryClient } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import { DocStatusBadge, ProgressBar } from './status'

type Entry = {
  id: number
  file: File
  state: 'uploading' | 'queued' | 'duplicate' | 'error'
  pct: number
  message?: string
  existing?: Doc
}

const CONCURRENCY = 2
let nextId = 0

function useUploader() {
  const qc = useQueryClient()
  const [entries, setEntries] = useState<Entry[]>([])
  const running = useRef(0)
  const waiting = useRef<Entry[]>([])

  const patch = useCallback((id: number, p: Partial<Entry>) => setEntries((es) => es.map((e) => (e.id === id ? { ...e, ...p } : e))), [])

  const pump = useCallback(() => {
    while (running.current < CONCURRENCY && waiting.current.length) {
      const e = waiting.current.shift() as Entry
      running.current++
      patch(e.id, { state: 'uploading', pct: 0 })
      uploadFile(e.file, (pct) => patch(e.id, { pct }))
        .then((item) => {
          if (item.outcome === 'queued') patch(e.id, { state: 'queued', pct: 100 })
          else if (item.outcome === 'duplicate') patch(e.id, { state: 'duplicate', existing: item.existing_document ?? undefined })
          else patch(e.id, { state: 'error', message: friendlyError(item.error?.code, item.error?.message) })
        })
        .catch((err: unknown) => patch(e.id, { state: 'error', message: errorText(err) }))
        .finally(() => {
          running.current--
          void qc.invalidateQueries({ queryKey: ['documents'] })
          pump()
        })
    }
  }, [patch, qc])

  const add = useCallback(
    (files: File[]) => {
      const fresh: Entry[] = files.map((file) => {
        const problem = precheck(file)
        return { id: nextId++, file, state: problem ? 'error' : 'uploading', pct: 0, message: problem ?? undefined }
      })
      setEntries((es) => [...fresh, ...es])
      waiting.current.push(...fresh.filter((e) => e.state === 'uploading'))
      pump()
    },
    [pump],
  )
  const dismiss = (id: number) => setEntries((es) => es.filter((e) => e.id !== id))
  const clearFinished = () => setEntries((es) => es.filter((e) => e.state === 'uploading'))
  return { entries, add, dismiss, clearFinished }
}

export function UploadZone() {
  const { entries, add, dismiss, clearFinished } = useUploader()
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const browse = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)

  const pick = (list: FileList | null) => {
    if (list?.length) add([...list])
  }
  const finished = entries.some((e) => e.state !== 'uploading')

  return (
    <div>
      <div
        onDragEnter={(e) => {
          e.preventDefault()
          depth.current++
          setDragging(true)
        }}
        onDragLeave={() => {
          if (--depth.current <= 0) setDragging(false)
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          depth.current = 0
          setDragging(false)
          pick(e.dataTransfer.files)
        }}
        className={cn(
          'sheet flex flex-col items-center gap-4 border-2 border-dashed px-5 py-10 text-center transition-colors duration-200 md:py-14',
          dragging ? 'drop-active border-primary bg-primary/5' : 'border-input',
        )}
      >
        <motion.div animate={dragging ? { y: -6, scale: 1.1 } : { y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 18 }} className="grid size-14 place-items-center rounded-full bg-primary/10 text-primary">
          <UploadCloud className="size-7" aria-hidden="true" />
        </motion.div>
        <div>
          <p className="font-display text-xl font-semibold md:text-2xl">{dragging ? 'Drop to upload' : 'Drag invoices here'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            PDF, JPG, PNG or WEBP · up to {MAX_UPLOAD_MB} MB and 20 pages each
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Button size="lg" onClick={() => browse.current?.click()}>
            <FileUp /> Choose files
          </Button>
          <Button size="lg" variant="outline" onClick={() => camera.current?.click()}>
            <Camera /> Take a photo
          </Button>
        </div>
        <input ref={browse} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose invoice files" onChange={(e) => { pick(e.target.files); e.target.value = '' }} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-label="Take a photo of an invoice" onChange={(e) => { pick(e.target.files); e.target.value = '' }} />
      </div>

      {entries.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-lg font-semibold">This session</h2>
            {finished && (
              <Button variant="ghost" size="sm" onClick={clearFinished}>
                Clear finished
              </Button>
            )}
          </div>
          <ul className="space-y-2" aria-live="polite">
            <AnimatePresence initial={false}>
              {entries.map((e) => (
                <motion.li key={e.id} layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="sheet flex items-start gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="min-w-0 max-w-full truncate font-medium">{e.file.name}</p>
                      <span className="num text-xs text-muted-foreground">{formatBytes(e.file.size)}</span>
                    </div>
                    {e.state === 'uploading' && (
                      <div className="mt-2 flex items-center gap-3">
                        <ProgressBar value={e.pct} label={`Uploading ${e.file.name}`} className="flex-1" />
                        <span className="num w-10 text-right text-xs text-muted-foreground">{e.pct}%</span>
                      </div>
                    )}
                    {e.state === 'queued' && (
                      <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Uploaded. Reading it now. Track progress below.
                      </p>
                    )}
                    {e.state === 'duplicate' && (
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                        <DocStatusBadge status="DUPLICATE" />
                        <span>
                          Already uploaded
                          {e.existing ? (
                            <>
                              {' '}
                              as{' '}
                              <Link to={`/invoices/${e.existing.id}`} className="font-medium underline underline-offset-4">
                                {e.existing.original_filename}
                              </Link>
                              .
                            </>
                          ) : (
                            '.'
                          )}{' '}
                          Nothing new was processed.
                        </span>
                      </p>
                    )}
                    {e.state === 'error' && (
                      <p role="alert" className="mt-1 flex items-start gap-2 text-sm font-medium text-destructive">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {e.message}
                      </p>
                    )}
                  </div>
                  {e.state !== 'uploading' && (
                    <Button variant="ghost" size="icon" aria-label={`Dismiss ${e.file.name}`} onClick={() => dismiss(e.id)}>
                      <X />
                    </Button>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </div>
      )}
    </div>
  )
}
