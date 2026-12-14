import { Faq } from '../sections/Faq'
import { Features } from '../sections/Features'
import { FinalCta } from '../sections/FinalCta'
import { Gst } from '../sections/Gst'
import { HowItWorks } from '../sections/HowItWorks'
import { Trust } from '../sections/Trust'

export default function Below() {
  return (
    <>
      <HowItWorks />
      <Features />
      <Gst />
      <Trust />
      <Faq />
      <FinalCta />
    </>
  )
}
