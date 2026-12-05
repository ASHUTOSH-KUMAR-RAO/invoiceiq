import { Check, Circle, Eye, EyeOff, Loader2 } from 'lucide-react'
import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { passwordChecks, passwordStrength } from '@/lib/schemas'
import { cn } from '@/lib/utils'

type FieldProps = Omit<ComponentProps<typeof Input>, 'id'> & {
  label: string
  error?: string
  hint?: ReactNode
  endAdornment?: ReactNode
}

export function TextField({ label, error, hint, endAdornment, className, ...props }: FieldProps) {
  const id = useId()
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <Input id={id} aria-invalid={!!error} aria-describedby={describedBy} className={cn(endAdornment && 'pr-12', className)} {...props} />
        {endAdornment && <div className="absolute inset-y-0 right-1 flex items-center">{endAdornment}</div>}
      </div>
      {hint && (
        <div id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

const STRENGTH = { empty: '', weak: 'Weak', good: 'Good', strong: 'Strong' } as const

export function PasswordField({
  label = 'Password',
  strengthOf,
  ...props
}: Omit<FieldProps, 'type' | 'hint' | 'endAdornment' | 'label'> & { label?: string; strengthOf?: string }) {
  const [shown, setShown] = useState(false)
  const pw = strengthOf ?? ''
  const strength = passwordStrength(pw)
  return (
    <TextField
      label={label}
      type={shown ? 'text' : 'password'}
      endAdornment={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-9 hover:translate-y-0"
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? <EyeOff /> : <Eye />}
        </Button>
      }
      hint={
        strengthOf !== undefined ? (
          <div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {passwordChecks(pw).map((c) => (
                <li key={c.label} className={cn('flex items-center gap-1.5', c.ok && 'text-foreground')}>
                  {c.ok ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : <Circle className="size-3.5" aria-hidden="true" />}
                  {c.label}
                  <span className="sr-only">{c.ok ? ' (met)' : ' (not met)'}</span>
                </li>
              ))}
            </ul>
            {strength !== 'empty' && <p className="mt-1.5 font-medium text-foreground">Strength: {STRENGTH[strength]}</p>}
          </div>
        ) : undefined
      }
      {...props}
    />
  )
}

export function SubmitButton({ loading, children, loadingText, className }: { loading: boolean; children: ReactNode; loadingText: string; className?: string }) {
  return (
    <Button type="submit" size="lg" className={cn('w-full', className)} disabled={loading} aria-busy={loading}>
      {loading ? (
        <>
          <Loader2 className="animate-spin" aria-hidden="true" /> {loadingText}
        </>
      ) : (
        children
      )}
    </Button>
  )
}

export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
      {message}
    </p>
  )
}
