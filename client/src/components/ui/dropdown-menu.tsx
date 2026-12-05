import * as M from '@radix-ui/react-dropdown-menu'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const DropdownMenu = M.Root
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
