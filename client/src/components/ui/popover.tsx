import * as P from '@radix-ui/react-popover'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Popover = P.Root
export const PopoverTrigger = P.Trigger
export const PopoverClose = P.Close

export const PopoverContent = ({ className, sideOffset = 8, ...p }: ComponentProps<typeof P.Content>) => (
  <P.Portal>
    <P.Content
      sideOffset={sideOffset}
      className={cn('z-50 rounded-lg border bg-popover text-popover-foreground shadow-(--shadow-sheet) outline-none', className)}
      {...p}
    />
  </P.Portal>
)
