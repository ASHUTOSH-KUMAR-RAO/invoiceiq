import { RotateCcw, TriangleAlert } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

type State = { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="grid min-h-dvh place-items-center p-6">
        <div className="sheet max-w-md p-8 text-center">
          <TriangleAlert className="mx-auto mb-4 size-8 text-destructive" aria-hidden="true" />
          <h1 className="text-2xl font-semibold">This page tore at the fold</h1>
          <p className="mt-2 text-muted-foreground">
            Something unexpected broke while drawing this screen. Your data is safe. Try again, or reload if it keeps happening.
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Button onClick={() => this.setState({ error: null })}>
              <RotateCcw /> Try again
            </Button>
            <Button variant="outline" onClick={() => window.location.reload()}>
              Reload page
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
