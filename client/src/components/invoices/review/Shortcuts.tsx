import { Keyboard } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

export const SHORTCUTS: { keys: string[]; does: string }[] = [
  { keys: ['Alt', '↓'], does: 'Next field' },
  { keys: ['Alt', '↑'], does: 'Previous field' },
  { keys: ['Ctrl', 'S'], does: 'Save now (⌘ S on Mac)' },
  { keys: ['Esc'], does: 'Clear the highlight' },
  { keys: ['?'], does: 'Show this help' },
]

const Key = ({ k }: { k: string }) => <kbd className="num rounded-sm border bg-muted px-2 py-0.5 text-xs font-semibold">{k}</kbd>

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>Review without leaving the keyboard. Fields are saved automatically a moment after you stop typing.</DialogDescription>
        <dl className="mt-4 divide-y">
          {SHORTCUTS.map((s) => (
            <div key={s.does} className="flex items-center justify-between gap-4 py-2.5 text-sm">
              <dt>{s.does}</dt>
              <dd className="flex items-center gap-1">
                {s.keys.map((k, i) => (
                  <span key={k} className="flex items-center gap-1">
                    {i > 0 && <span aria-hidden="true">+</span>}
                    <Key k={k} />
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 text-right">
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ShortcutsHint({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="hidden h-9 items-center gap-2 rounded-md px-2 md:inline-flex text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
      <Keyboard className="size-4" aria-hidden="true" />
      <span>
        <Key k="Alt" /> <Key k="↓" /> next field · <Key k="Ctrl" /> <Key k="S" /> save · <Key k="?" /> help
      </span>
    </button>
  )
}
