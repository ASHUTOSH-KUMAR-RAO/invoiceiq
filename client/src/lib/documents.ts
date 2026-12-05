import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiError, api, get, send, type ApiEnvelope } from './api'

export type DocStatus = 'QUEUED' | 'PROCESSING' | 'OCR_DONE' | 'FAILED'
export type Engine = 'PDF_TEXT' | 'TESSERACT'

export type Doc = {
  id: string
  original_filename: string
  content_type: string
  size_bytes: number
  page_count: number
  status: DocStatus
  progress: number
  stage: string | null
  error_code: string | null
  error_message: string | null
  ocr_engine: Engine | null
  ocr_confidence: number | null
  has_thumbnail: boolean
  uploaded_by: { id: string; name: string } | null
  created_at: string
  started_at: string | null
  completed_at: string | null
}
export type Word = { text: string; confidence: number; bbox: [number, number, number, number] }
export type DocPage = { page_number: number; width: number; height: number; text: string; engine: Engine; confidence: number | null; words: Word[] }
export type DocDetail = Doc & { pages: DocPage[] }
export type DocList = { items: Doc[]; next_cursor: string | null }
export type UploadItem = {
  filename: string
  outcome: 'queued' | 'duplicate' | 'rejected'
  document: Doc | null
  existing_document: Doc | null
  error: { code: string; message: string } | null
}

export const MAX_UPLOAD_MB = 10
export const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp'
export const isActive = (s: DocStatus) => s === 'QUEUED' || s === 'PROCESSING'

/** Friendly copy for every error code the upload and OCR pipeline can produce. */
const COPY: Record<string, string> = {
  unsupported_type: 'Only PDF, JPG, PNG or WEBP files can be uploaded.',
  file_too_large: `This file is over ${MAX_UPLOAD_MB} MB. Compress it or split it into smaller files.`,
  too_many_pages: 'This PDF has more than 20 pages. Split it into smaller files and upload them separately.',
  encrypted_pdf: 'This PDF is password-protected. Remove the password, then upload it again.',
  corrupt_file: "We couldn't open this file. It may be damaged. Try exporting or scanning it again.",
  empty_file: 'This file is empty.',
  image_too_large: 'This image is too large to process. Try a smaller photo or lower resolution.',
  too_many_files: 'Too many files at once. Upload up to 10 at a time.',
  rate_limited: "You're uploading very quickly. Wait a moment, then try again.",
  storage_unavailable: 'File storage is unavailable right now. Try again in a minute.',
  ocr_unavailable: 'Our text reader is unavailable right now. Try again shortly.',
  ocr_timeout: 'Reading this file took too long. Retry, or upload a clearer or smaller copy.',
  processing_failed: "We couldn't read this file after several tries. You can retry it.",
  network_error: 'Upload interrupted. Check your connection and try again.',
  timeout: 'The upload took too long. Check your connection and try again.',
}
export const friendlyError = (code: string | null | undefined, fallback?: string | null) =>
  (code && COPY[code]) || fallback || 'Something went wrong. Try again.'
export const errorText = (e: unknown) => (e instanceof ApiError ? friendlyError(e.code, e.message) : 'Something went wrong. Try again.')

/** Checks the browser can do before sending anything; the server re-checks everything. */
export function precheck(file: File): string | null {
  if (file.size === 0) return COPY.empty_file
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return COPY.file_too_large
  const ok = /\.(pdf|jpe?g|png|webp)$/i.test(file.name) || /^(application\/pdf|image\/(jpeg|png|webp))$/.test(file.type)
  return ok ? null : COPY.unsupported_type
}

export const formatBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

// ───────────────────────── API ─────────────────────────
export async function uploadFile(file: File, onProgress: (pct: number) => void): Promise<UploadItem> {
  const body = new FormData()
  body.append('files', file, file.name)
  try {
    const res = await api.post<ApiEnvelope<{ items: UploadItem[] }>>('/documents', body, {
      timeout: 120_000,
      onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
    })
    return (res.data.data as { items: UploadItem[] }).items[0]
  } catch (e) {
    // An all-rejected request comes back as an error that still carries the per-file result.
    if (e instanceof ApiError && Array.isArray(e.details) && e.details[0]) return e.details[0] as UploadItem
    throw e
  }
}

export const fetchBlob = async (url: string) => (await api.get<Blob>(url, { responseType: 'blob', timeout: 60_000 })).data

/** Images and downloads need the bearer token, which <img src> can't send: fetch as a blob instead. */
export function useBlobUrl(url: string | null) {
  const q = useQuery({ queryKey: ['blob', url], queryFn: () => fetchBlob(url as string), enabled: !!url, staleTime: Infinity, gcTime: 10 * 60_000 })
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!q.data) return setObjectUrl(null)
    const u = URL.createObjectURL(q.data)
    setObjectUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [q.data])
  return { url: objectUrl, loading: q.isPending && !!url, failed: q.isError }
}

export async function downloadOriginal(doc: Doc) {
  const blob = await fetchBlob(`/documents/${doc.id}/file`)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = doc.original_filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

export type ListFilters = { status: DocStatus | 'ALL'; q: string }

export function useDocuments(orgId: string | undefined, f: ListFilters, opts: { limit?: number; poll?: boolean } = {}) {
  const limit = opts.limit ?? 20
  return useInfiniteQuery({
    queryKey: ['documents', orgId, f.status, f.q, limit],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: String(limit) })
      if (pageParam) p.set('cursor', pageParam)
      if (f.status !== 'ALL') p.set('status', f.status)
      if (f.q.trim()) p.set('q', f.q.trim())
      return get<DocList>(`/documents?${p}`)
    },
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    enabled: !!orgId,
    // Polling fallback, only while the live stream is down and something is still running.
    refetchInterval: (q) => (opts.poll && q.state.data?.pages.some((pg) => pg.items.some((d) => isActive(d.status))) ? 4000 : false),
  })
}

export function useDocument(id: string | undefined, poll: boolean) {
  return useQuery({
    queryKey: ['document', id],
    queryFn: () => get<DocDetail>(`/documents/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (poll && q.state.data && isActive(q.state.data.status) ? 4000 : false),
  })
}

export function useDocumentActions() {
  const qc = useQueryClient()
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['documents'] }), qc.invalidateQueries({ queryKey: ['document'] })])
  const retry = useMutation({ mutationFn: (id: string) => send<Doc>('post', `/documents/${id}/retry`), onSuccess: refresh })
  const remove = useMutation({ mutationFn: (id: string) => send('delete', `/documents/${id}`), onSuccess: refresh })
  return { retry, remove }
}
