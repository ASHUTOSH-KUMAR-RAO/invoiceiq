import { useQuery } from '@tanstack/react-query'
import { Loader2, MessageSquare, Pencil, Trash2 } from 'lucide-react'
import { useId, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { get } from '@/lib/api'
import { errorText } from '@/lib/documents'
import type { Member } from '@/lib/types'
import { mentionedIds, useCommentActions, useComments, type Comment } from '@/lib/workflow'
import { cn } from '@/lib/utils'
import { useAuth } from '@/providers/auth'

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const box = 'min-h-24 w-full rounded-md border border-input bg-card px-4 py-3 text-base hover:border-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm'

/** The "@query" being typed at the caret, if any. */
function activeMention(text: string, caret: number): { start: number; query: string } | null {
  const m = /(?:^|\s)@([\p{L}\p{N}.' -]{0,40})$/u.exec(text.slice(0, caret))
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null
}

function MentionBox({ value, onChange, members, label, autoFocus }: { value: string; onChange: (v: string) => void; members: Member[]; label: string; autoFocus?: boolean }) {
  const id = useId()
  const ref = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  const [index, setIndex] = useState(0)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const at = activeMention(value, caret)
  const options = useMemo(
    () => (at ? members.filter((m) => m.name.toLowerCase().includes(at.query.toLowerCase())).slice(0, 6) : []),
    [at?.query, members], // eslint-disable-line
  )
  const open = !!at && options.length > 0 && dismissed !== at.start
  const pick = (m: Member) => {
    if (!at) return
    const next = `${value.slice(0, at.start)}@${m.name} ${value.slice(caret)}`
    onChange(next)
    const pos = at.start + m.name.length + 2
    requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }
  return (
    <div>
      <label htmlFor={`${id}-ta`} className="sr-only">{label}</label>
      <textarea
        id={`${id}-ta`}
        ref={ref}
        className={box}
        value={value}
        maxLength={2000}
        autoFocus={autoFocus}
        placeholder="Write a comment. Type @ to mention a teammate."
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${id}-o${index}` : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          setCaret(e.target.selectionStart)
          setIndex(0)
          setDismissed(null)
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (!open) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => (i + 1) % options.length) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => (i - 1 + options.length) % options.length) }
          else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(options[index]) }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(at.start) }
        }}
      />
      <ul id={`${id}-list`} role="listbox" aria-label="People to mention" hidden={!open} className="mt-1 overflow-hidden rounded-md border bg-card shadow-md">
        {options.map((m, i) => (
          <li key={m.user_id} id={`${id}-o${i}`} role="option" aria-selected={i === index} onMouseDown={(e) => { e.preventDefault(); pick(m) }} className={cn('flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm', i === index && 'bg-muted')}>
            <Avatar name={m.name} className="size-7 text-xs" />
            <span className="font-medium">{m.name}</span>
            <span className="text-xs text-muted-foreground">{m.role.toLowerCase()}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Body({ c }: { c: Comment }) {
  if (c.deleted) return <p className="mt-1 text-sm italic text-muted-foreground">This comment was deleted.</p>
  const names = c.mentions.map((m) => m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const parts = names.length ? (c.body ?? '').split(new RegExp(`(@(?:${names.join('|')}))`, 'g')) : [c.body ?? '']
  return (
    <p className="mt-1 whitespace-pre-wrap break-words text-sm">
      {parts.map((p, i) => (i % 2 === 1 ? <strong key={i} className="rounded bg-primary/10 px-1 font-semibold">{p}</strong> : p))}
    </p>
  )
}

function Item({ c, invoiceId, members }: { c: Comment; invoiceId: string; members: Member[] }) {
  const actions = useCommentActions(invoiceId)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(c.body ?? '')
  const [confirm, setConfirm] = useState(false)
  const save = () =>
    actions.edit.mutate({ id: c.id, body: text.trim(), mentions: mentionedIds(text, members) }, { onSuccess: () => setEditing(false), onError: (e) => toast.error(errorText(e)) })
  return (
    <li className="flex gap-3">
      <Avatar name={c.author_name} className="mt-0.5 size-9 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <strong className="font-semibold">{c.author_name}</strong>
          <time dateTime={c.created_at} className="num text-xs text-muted-foreground">{when(c.created_at)}</time>
          {c.edited_at && !c.deleted && <span className="text-xs text-muted-foreground">(edited)</span>}
        </p>
        {editing ? (
          <div className="mt-2 space-y-2">
            <MentionBox value={text} onChange={setText} members={members} label="Edit your comment" autoFocus />
            <div className="flex gap-2">
              <Button size="sm" disabled={!text.trim() || actions.edit.isPending} onClick={save}>{actions.edit.isPending && <Loader2 className="animate-spin" />} Save</Button>
              <Button size="sm" variant="outline" onClick={() => { setEditing(false); setText(c.body ?? '') }}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Body c={c} />
        )}
        {!editing && !c.deleted && (c.can_edit || c.can_delete) && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {c.can_edit && (
              <Button size="sm" variant="ghost" className="h-9 px-3" onClick={() => setEditing(true)} aria-label={`Edit comment by ${c.author_name}`}>
                <Pencil /> Edit
              </Button>
            )}
            {c.can_delete && !confirm && (
              <Button size="sm" variant="ghost" className="h-9 px-3" onClick={() => setConfirm(true)} aria-label={`Delete comment by ${c.author_name}`}>
                <Trash2 /> Delete
              </Button>
            )}
            {confirm && (
              <span className="flex items-center gap-1 text-sm" role="group" aria-label="Confirm delete">
                Delete this comment?
                <Button size="sm" variant="outline" className="h-9 px-3" disabled={actions.remove.isPending} onClick={() => actions.remove.mutate(c.id, { onError: (e) => toast.error(errorText(e)), onSettled: () => setConfirm(false) })}>Delete</Button>
                <Button size="sm" variant="ghost" className="h-9 px-3" onClick={() => setConfirm(false)}>Keep</Button>
              </span>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

export function Comments({ invoiceId }: { invoiceId: string }) {
  const { me } = useAuth()
  const orgId = me?.active_organization.id
  const list = useComments(invoiceId)
  const actions = useCommentActions(invoiceId)
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => get<Member[]>('/orgs/current/members'), enabled: !!orgId })
  const [text, setText] = useState('')
  const people = members.data ?? []
  const items = list.data?.items ?? []
  const post = () => {
    const body = text.trim()
    if (!body) return
    actions.add.mutate({ body, mentions: mentionedIds(body, people) }, { onSuccess: () => setText(''), onError: (e) => toast.error(errorText(e)) })
  }
  return (
    <section aria-labelledby="cm-h" className="sheet mt-6 p-4 md:p-5">
      <h2 id="cm-h" className="flex items-center gap-2 text-lg font-semibold">
        <MessageSquare className="size-5" aria-hidden="true" /> Comments <span className="num text-sm font-normal text-muted-foreground">({items.filter((i) => !i.deleted).length})</span>
      </h2>
      <div className="mt-4" aria-live="polite">
        {list.isPending ? (
          <div role="status" aria-label="Loading comments" className="space-y-3"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-2/3" /></div>
        ) : list.isError ? (
          <div role="alert" className="text-sm">
            <p className="font-medium">We couldn’t load the comments.</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void list.refetch()}>Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No comments yet. Ask a question or leave a note for the next person.</p>
        ) : (
          <ul className="space-y-5">{items.map((c) => <Item key={c.id} c={c} invoiceId={invoiceId} members={people} />)}</ul>
        )}
      </div>
      <form className="mt-5 space-y-2 border-t pt-4" onSubmit={(e) => { e.preventDefault(); post() }}>
        <MentionBox value={text} onChange={setText} members={people} label="Add a comment" />
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Mentioned teammates get a notification.</p>
          <Button type="submit" disabled={!text.trim() || actions.add.isPending}>{actions.add.isPending && <Loader2 className="animate-spin" />} Comment</Button>
        </div>
      </form>
    </section>
  )
}
