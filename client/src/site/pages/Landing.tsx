import { lazy, Suspense } from 'react'
import { Hero } from '../sections/Hero'
import { Marquee } from '../sections/Marquee'

// Everything under the fold is its own chunk inside a Suspense boundary. The server HTML already has it;
// React then hydrates it in small slices when idle instead of in one long task with the hero.
const Below = lazy(() => import('./Below'))

export default function Landing() {
  return (
    <>
      <Hero />
      <Marquee />
      <Suspense fallback={null}>
        <Below />
      </Suspense>
    </>
  )
}
