import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { FormAlert, PasswordField, SubmitButton, TextField } from '@/components/auth/forms'
import { ApiError } from '@/lib/api'
import { applyServerError } from '@/lib/forms'
import { loginSchema, type LoginValues } from '@/lib/schemas'
import { useAuth } from '@/providers/auth'

export default function Login() {
  const { login } = useAuth()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) })

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try {
      await login(v.email, v.password) // PublicRoute redirects once the session is set
    } catch (e) {
      if (e instanceof ApiError && e.status === null) toast.error(e.message)
      setFormError(applyServerError(e, setError))
    }
  })

  return (
    <div>
      <h1 className="text-4xl font-semibold">Welcome back</h1>
      <p className="mt-2 text-muted-foreground">Sign in to your workspace.</p>
      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        <FormAlert message={formError} />
        <TextField label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <PasswordField autoComplete="current-password" error={errors.password?.message} {...register('password')} />
        <SubmitButton loading={isSubmitting} loadingText="Signing in…">
          Sign in
        </SubmitButton>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        New to InvoiceIQ?{' '}
        <Link to="/register" className="font-medium text-foreground underline underline-offset-4">
          Create an account
        </Link>
      </p>
    </div>
  )
}
