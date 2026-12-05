import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const buttonVariants = cva(
  [
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium',
    'transition-[transform,box-shadow,background-color,color,border-color] duration-150 ease-out',
    'hover:-translate-y-px active:translate-y-px active:duration-75',
    'disabled:pointer-events-auto disabled:translate-y-0 disabled:opacity-50 disabled:shadow-none',
    '[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-(--shadow-press) hover:bg-primary-hover hover:shadow-md disabled:hover:bg-primary',
        outline:
          'border border-input bg-card/60 text-foreground hover:bg-muted hover:border-foreground/40',
        ghost: 'text-foreground hover:bg-muted',
        link: 'h-auto px-0 text-foreground underline underline-offset-4 decoration-border hover:decoration-foreground hover:translate-y-0',
      },
      size: {
        default: 'h-11 px-6 text-[0.9375rem]',
        sm: 'h-9 px-4 text-sm',
        lg: 'h-13 px-8 text-base',
        icon: 'size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

type Props = ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }

export function Button({ className, variant, size, asChild = false, ...props }: Props) {
  const Comp = asChild ? Slot : 'button'
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />
}
