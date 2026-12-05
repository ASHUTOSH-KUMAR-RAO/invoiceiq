import { FileUp } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const OK = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const MAX = 10 * 1024 * 1024

export function DropZone({ onFile }: { onFile: (name: string) => void }) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const accept = (file: File | undefined) => {
    if (!file) return
    if (!OK.includes(file.type)) return void toast.error('That file type is not supported', { description: 'Use a PDF, JPG, PNG or WebP invoice.' })
    if (file.size > MAX) return void toast.error('That file is over 10 MB', { description: 'Compress it or upload a single page.' })
    onFile(file.name)
    toast.success('Reading your invoice', { description: 'This is a preview. Nothing leaves your browser.' })
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    accept(e.dataTransfer.files[0])
  }

  return (
    <div
      id="upload"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        'flex flex-col items-start gap-4 rounded-lg border-2 border-dashed bg-card/70 p-5 transition-colors sm:flex-row sm:items-center sm:p-6',
        over ? 'border-primary bg-card' : 'border-input',
      )}
    >
      <div className={cn('grid size-12 shrink-0 place-items-center rounded-md border bg-background transition-transform', over && '-translate-y-1 border-primary')}>
        <FileUp className="size-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{over ? 'Release to read it' : 'Drop an invoice here'}</p>
        <p className="text-sm text-muted-foreground">PDF, JPG or PNG, up to 10 MB</p>
      </div>
      <input ref={input} type="file" accept={OK.join(',')} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { accept(e.target.files?.[0]); e.target.value = '' }} />
      <Button onClick={() => input.current?.click()} className="w-full sm:w-auto">
        Choose file
      </Button>
    </div>
  )
}
