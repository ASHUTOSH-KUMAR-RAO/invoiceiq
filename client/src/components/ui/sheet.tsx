import * as D from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Sheet = D.Root
export const SheetTrigger = D.Trigger
export const SheetClose = D.Close
export const SheetTitle = ({ className, ...p }: ComponentProps<typeof D.Title>) => (
  <D.Title className={cn('font-display text-lg font-semibold', className)} {...p} />
)
export const SheetDescription = D.Description

/** Rendered through a portal; full-height (100dvh) fixed panel. */
export function SheetContent({ className, children, closeLabel = 'Close menu', ...p }: ComponentProps<typeof D.Content> & { closeLabel?: string }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-foreground/40 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
      <D.Content
        className={cn(
          'fixed inset-y-0 right-0 z-50 flex h-dvh w-[min(22rem,88vw)] flex-col border-l bg-background shadow-xl',
          'data-[state=open]:animate-in data-[state=open]:slide-in-from-right data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right',
          'data-[state=open]:duration-300 data-[state=closed]:duration-200',
          className,
        )}
        {...p}
      >
        {children}
        <D.Close
          aria-label={closeLabel}
          className="absolute right-3 top-3 grid size-11 place-items-center rounded-md text-foreground hover:bg-muted"
        >
          <X className="size-5" />
        </D.Close>
      </D.Content>
    </D.Portal>
  )
}
