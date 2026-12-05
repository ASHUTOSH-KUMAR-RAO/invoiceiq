import * as T from '@radix-ui/react-tooltip'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const TooltipProvider = ({ delayDuration = 200, ...p }: ComponentProps<typeof T.Provider>) => (
  <T.Provider delayDuration={delayDuration} {...p} />
)
export const Tooltip = T.Root
export const TooltipTrigger = T.Trigger

export const TooltipContent = ({ className, sideOffset = 6, ...p }: ComponentProps<typeof T.Content>) => (
  <T.Portal>
    <T.Content
      sideOffset={sideOffset}
      className={cn(
        'z-50 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background shadow-md',
        'animate-in fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
        className,
      )}
      {...p}
    />
  </T.Portal>
)
