import { Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { useTheme, type Theme } from '@/providers/theme'

const OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/** Three plain radio buttons: no menu library, so it costs almost nothing on the public pages. */
export function ThemeSwitch() {
  const { theme, setTheme } = useTheme()
  // The saved theme is only known in the browser; nothing is marked until mount so prerendered HTML matches.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-md border border-input bg-card/60 p-0.5">
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const on = mounted && theme === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => setTheme(value)}
            className={cn(
              'grid size-9 place-items-center rounded-sm transition-colors',
              on ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
