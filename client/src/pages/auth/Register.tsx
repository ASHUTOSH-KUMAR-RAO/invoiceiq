import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { FormAlert, PasswordField, SubmitButton, TextField } from '@/components/auth/forms'
import { ApiError } from '@/lib/api'
import { applyServerError } from '@/lib/forms'
import { registerSchema, type RegisterValues } from '@/lib/schemas'
import { useAuth } from '@/providers/auth'

export default function Register() {
  const { register: signUp } = useAuth()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) })

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try {
      await signUp(v)
      toast.success('Workspace created', { description: `Welcome to InvoiceIQ, ${v.name.split(' ')[0]}.` })
    } catch (e) {
      if (e instanceof ApiError && e.status === null) toast.error(e.message)
      setFormError(applyServerError(e, setError))
    }
  })

  return (
    <div>
      <h1 className="text-4xl font-semibold">Create your workspace</h1>
      <p className="mt-2 text-muted-foreground">You'll be the admin. Invite your team once you're in.</p>
      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        <FormAlert message={formError} />
        <TextField label="Your name" autoComplete="name" error={errors.name?.message} {...register('name')} />
        <TextField label="Work email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <TextField label="Company name" autoComplete="organization" error={errors.organization_name?.message} {...register('organization_name')} />
        <PasswordField autoComplete="new-password" strengthOf={watch('password') ?? ''} error={errors.password?.message} {...register('password')} />
        <SubmitButton loading={isSubmitting} loadingText="Creating workspace…">
          Create workspace
        </SubmitButton>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </div>
  )
}
