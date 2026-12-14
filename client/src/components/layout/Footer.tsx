import { ThemeSwitch } from './ThemeSwitch'

export function Footer() {
  return (
    <footer className="mt-24">
      <div className="mx-auto flex max-w-6xl items-center justify-between border-t px-5 py-4 md:px-8">
        <p className="text-sm text-muted-foreground">Made by Avishka</p>
        <ThemeSwitch />
      </div>
    </footer>
  )
}
