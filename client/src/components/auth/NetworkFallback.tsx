import { RotateCcw, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/providers/auth'

export function NetworkFallback() {
  const { retry } = useAuth()
  return (
    <div role="alert" className="mx-auto grid max-w-md place-items-center px-5 py-24 text-center">
      <WifiOff className="mb-4 size-8 text-muted-foreground" aria-hidden="true" />
      <h1 className="text-2xl font-semibold">We can't reach InvoiceIQ</h1>
      <p className="mt-2 text-muted-foreground">Check your connection. You're still signed in; nothing was lost.</p>
      <Button className="mt-6" onClick={retry}>
        <RotateCcw /> Try again
      </Button>
    </div>
  )
}
