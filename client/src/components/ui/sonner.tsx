import { Toaster as Sonner } from 'sonner'
import { useTheme } from '@/providers/theme'

export function Toaster() {
  const { resolved } = useTheme()
  return (
    <Sonner
      theme={resolved}
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast: '!bg-popover !text-popover-foreground !border-border !shadow-(--shadow-sheet) !rounded-lg',
          description: '!text-muted-foreground',
        },
      }}
    />
  )
}
