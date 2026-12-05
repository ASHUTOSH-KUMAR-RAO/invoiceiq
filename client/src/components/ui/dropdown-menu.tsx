import * as M from '@radix-ui/react-dropdown-menu'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Non-modal: avoids aria-hidden on the rest of the page, which axe flags when the skip link is focusable. */
export const DropdownMenu = (props: ComponentProps<typeof M.Root>) => <M.Root modal={false} {...props} />
export const DropdownMenuTrigger = M.Trigger

export const DropdownMenuContent = ({ className, sideOffset = 8, ...p }: ComponentProps<typeof M.Content>) => (
  <M.Portal>
    <M.Content
      sideOffset={sideOffset}
      className={cn(
        'z-50 min-w-40 rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-(--shadow-sheet)',
        'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
        className,
      )}
      {...p}
    />
  </M.Portal>
)

export const DropdownMenuItem = ({ className, ...p }: ComponentProps<typeof M.Item>) => (
  <M.Item
    className={cn(
      'flex h-10 items-center gap-2.5 rounded-sm px-3 text-sm outline-none select-none',
      'data-[highlighted]:bg-muted data-[disabled]:opacity-50 [&_svg]:size-4',
      className,
    )}
    {...p}
  />
)

export const DropdownMenuLabel = ({ className, ...p }: ComponentProps<typeof M.Label>) => (
  <M.Label className={cn('px-3 py-2 text-sm', className)} {...p} />
)
export const DropdownMenuSeparator = ({ className, ...p }: ComponentProps<typeof M.Separator>) => (
  <M.Separator className={cn('-mx-1.5 my-1.5 h-px bg-border', className)} {...p} />
)
