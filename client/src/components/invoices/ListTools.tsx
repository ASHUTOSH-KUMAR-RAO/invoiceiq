import { Bookmark, BookmarkPlus, ChevronDown, Download, FileCode2, FileSpreadsheet, FileText, Loader2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { errorText } from '@/lib/documents'
import { isFiltered, type InvoiceFilters } from '@/lib/invoices'
import { useExport, useViewActions, useViews, viewToFilters, type ExportKind } from '@/lib/reports'
import { useAuth } from '@/providers/auth'

const FORMATS: { kind: ExportKind; label: string; hint: string; icon: typeof FileText }[] = [
  { kind: 'csv', label: 'CSV', hint: 'Invoices, one row each', icon: FileText },
  { kind: 'xlsx', label: 'Excel', hint: 'Summary, invoices and line items', icon: FileSpreadsheet },
  { kind: 'tally', label: 'Tally XML', hint: 'Approved and paid, as purchase vouchers', icon: FileCode2 },
]

/** Exports honour the filters currently applied to the list. */
export function ExportMenu({ f }: { f: InvoiceFilters }) {
  const exp = useExport()
  const run = (kind: ExportKind) =>
    exp.mutate({ kind, f }, {
      onSuccess: ({ skipped }) => toast.success(skipped ? `Downloaded. ${skipped} ${skipped === 1 ? 'invoice was' : 'invoices were'} skipped: missing date, vendor or total.` : 'Download started'),
      onError: (e) => toast.error(errorText(e)),
    })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" disabled={exp.isPending} className="cursor-pointer">
          {exp.isPending ? <Loader2 className="animate-spin" /> : <Download />} Export <ChevronDown className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{isFiltered(f) ? 'Exports the invoices matching your filters' : 'Exports all invoices'}</DropdownMenuLabel>
        {FORMATS.map(({ kind, label, hint, icon: Icon }) => (
          <DropdownMenuItem key={kind} onSelect={() => run(kind)} className="h-auto cursor-pointer items-start py-2">
            <Icon className="mt-0.5" />
            <span><span className="block font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SavedViews({ f, onApply }: { f: InvoiceFilters; onApply: (f: Partial<InvoiceFilters>) => void }) {
  const { me } = useAuth()
  const views = useViews(me?.active_organization.id)
  const { save, remove } = useViewActions()
  const [selected, setSelected] = useState('')
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const list = views.data ?? []
  const current = list.find((v) => v.id === selected)

  const submit = () => {
    if (!name.trim()) return setErr('Give the view a name.')
    save.mutate({ name: name.trim(), f }, {
      onSuccess: (v) => { setNaming(false); setName(''); setErr(null); setSelected(v.id); toast.success('View saved') },
      onError: (e) => setErr(errorText(e)),
    })
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Bookmark className="size-4 text-muted-foreground" aria-hidden="true" />
      <label htmlFor="views-select" className="sr-only">Saved views</label>
      <Select id="views-select" value={selected} disabled={views.isPending || list.length === 0} className="w-56" onChange={(e) => { setSelected(e.target.value); const v = list.find((x) => x.id === e.target.value); if (v) onApply({ ...viewToFilters(v) }) }}>
        <option value="">{views.isError ? 'Saved views unavailable' : list.length ? 'Saved views' : 'No saved views yet'}</option>
        {list.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </Select>
      {current && (
        <Button type="button" variant="ghost" size="icon" aria-label={`Delete view ${current.name}`} disabled={remove.isPending} className="cursor-pointer" onClick={() => remove.mutate(current.id, { onSuccess: () => { setSelected(''); toast.success('View deleted') }, onError: (e) => toast.error(errorText(e)) })}>
          <Trash2 />
        </Button>
      )}
      {naming ? (
        <form className="flex flex-wrap items-start gap-2" noValidate onSubmit={(e) => { e.preventDefault(); submit() }}>
          <div>
            <label htmlFor="view-name" className="sr-only">View name</label>
            <Input id="view-name" autoFocus maxLength={60} placeholder="Name this view" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'view-err' : undefined} className="w-48" />
            {err && <p id="view-err" role="alert" className="mt-1 text-sm font-medium text-destructive">{err}</p>}
          </div>
          <Button type="submit" disabled={save.isPending} className="cursor-pointer">{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
          <Button type="button" variant="ghost" className="cursor-pointer" onClick={() => { setNaming(false); setErr(null) }}>Cancel</Button>
        </form>
      ) : (
        <Button type="button" variant="outline" className="cursor-pointer" onClick={() => setNaming(true)}>
          <BookmarkPlus /> Save current filters
        </Button>
      )}
    </div>
  )
}
