import { Button } from '@/components/ui/button'

export default function NotFound() {
  return (
    <section className="mx-auto grid max-w-6xl place-items-start gap-6 px-5 py-24 md:px-8 md:py-32">
      <p className="num text-sm text-muted-foreground">Error 404</p>
      <h1 className="text-5xl font-semibold md:text-7xl">No entry on this page</h1>
      <p className="max-w-md text-lg text-muted-foreground">
        The page you tried to open isn't in the books. Check the address, or head back to the start.
      </p>
      <Button asChild size="lg">
        <a href="/">Back to home</a>
      </Button>
    </section>
  )
}
