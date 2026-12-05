import { cn } from '@/lib/utils'

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    // Initials are painted from an attribute, not DOM text: the avatar is decorative, and a menu button
    // labelled "Account menu for X" would otherwise fail WCAG 2.5.3 (label must contain visible text).
    <span
      aria-hidden="true"
      data-initials={initials(name)}
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-full border bg-muted font-display text-sm font-semibold before:content-[attr(data-initials)]',
        className,
      )}
    />
  )
}
