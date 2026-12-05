import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Card = ({ className, ...p }: ComponentProps<'div'>) => (
  <div className={cn('sheet text-card-foreground', className)} {...p} />
)
export const CardHeader = ({ className, ...p }: ComponentProps<'div'>) => (
  <div className={cn('flex flex-col gap-1.5 p-6', className)} {...p} />
)
export const CardTitle = ({ className, ...p }: ComponentProps<'h3'>) => (
  <h3 className={cn('font-display text-xl font-semibold leading-snug', className)} {...p} />
)
export const CardDescription = ({ className, ...p }: ComponentProps<'p'>) => (
  <p className={cn('text-sm text-muted-foreground', className)} {...p} />
)
export const CardContent = ({ className, ...p }: ComponentProps<'div'>) => (
  <div className={cn('p-6 pt-0', className)} {...p} />
)
export const CardFooter = ({ className, ...p }: ComponentProps<'div'>) => (
  <div className={cn('flex items-center p-6 pt-0', className)} {...p} />
)
