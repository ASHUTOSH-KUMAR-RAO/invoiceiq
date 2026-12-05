import { Plus, Trash2 } from 'lucide-react'
import { useFieldArray, type UseFormReturn } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { EMPTY_LINE, formatMoney, type FormValues, type LineForm } from '@/lib/review'

const cell = 'h-10 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-sm hover:border-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'
type Col = { key: keyof LineForm; label: string; width: string; money?: boolean; numeric?: boolean }
const COLS: Col[] = [
  { key: 'description', label: 'Description', width: 'min-w-48' },
  { key: 'hsn_sac', label: 'HSN/SAC', width: 'w-24' },
  { key: 'quantity', label: 'Qty', width: 'w-20', numeric: true },
  { key: 'unit', label: 'Unit', width: 'w-20' },
  { key: 'unit_price', label: 'Rate (₹)', width: 'w-32', money: true },
  { key: 'tax_rate', label: 'GST %', width: 'w-20', numeric: true },
  { key: 'amount', label: 'Amount (₹)', width: 'w-36', money: true },
]

export function LineItems({ locked, form, recalc, hasIssue }: { locked: boolean; form: UseFormReturn<FormValues>; recalc: (row?: number) => void; hasIssue: boolean }) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'line_items' })
  return (
    <div>
      {fields.length === 0 ? (
        <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">No line items were found. Add them if the invoice lists any.</p>
      ) : (
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Line items table, scrolls sideways on small screens">
          <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0"><table className="w-full min-w-[46rem] border-separate border-spacing-y-2 text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                {COLS.map((c) => (
                  <th key={c.key} scope="col" className={`px-1 pb-1 font-medium ${c.width}`}>
                    {c.label}
                  </th>
                ))}
                <th scope="col" className="w-12 pb-1">
                  <span className="sr-only">Remove row</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f, i) => (
                <tr key={f.id}>
                  {COLS.map((c) => (
                    <td key={c.key} className="px-1 align-top">
                      <input
                        id={`line-${i}-${c.key}`}
                        aria-label={`${c.label}, line ${i + 1}`}
                        aria-invalid={hasIssue && c.key === 'amount' ? true : undefined}
                        inputMode={c.money || c.numeric ? 'decimal' : undefined}
                        className={`${cell} ${c.money || c.numeric ? 'num text-right' : ''}`}
                        {...form.register(`line_items.${i}.${c.key}`, {
                          onChange: () => (c.key === 'quantity' || c.key === 'unit_price' ? recalc(i) : c.key === 'amount' ? recalc() : undefined),
                          onBlur: (e: { target: { value: string } }) => c.money && form.setValue(`line_items.${i}.${c.key}`, formatMoney(e.target.value)),
                        })}
                      />
                    </td>
                  ))}
                  <td className="px-1 align-top">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-10"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => {
                        remove(i)
                        queueMicrotask(() => recalc())
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></fieldset>
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-3"
        disabled={locked}
        onClick={() => {
          append({ ...EMPTY_LINE })
          queueMicrotask(() => document.getElementById(`line-${fields.length}-description`)?.focus())
        }}
      >
        <Plus /> Add line
      </Button>
    </div>
  )
}
