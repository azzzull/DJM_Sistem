import { useEffect, useState } from 'react'

type Reader<T> = (signal: AbortSignal) => Promise<T>
type Result<T> = { status: 'ready'; data: T } | { status: 'error'; description: string }
type Response<T> = { reader: Reader<T>; attempt: number; revision: number; result: Result<T> }

export function useRead<T>(reader: Reader<T> | null, debounce = 0, revision = 0) {
  const [response, setResponse] = useState<Response<T> | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!reader) return
    const controller = new AbortController()

    const publish = (result: Result<T>) => {
      clearTimeout(timeout)
      if (!controller.signal.aborted) setResponse({ reader, attempt, revision, result })
    }
    const failed = (error?: unknown) => {
      const code = typeof error === 'object' && error && 'code' in error ? error.code : null
      const status = typeof error === 'object' && error && 'status' in error ? error.status : null
      const description = !navigator.onLine ? 'Anda sedang offline. Sambungkan internet dan coba lagi.'
        : code === 'PGRST202' ? 'API ini belum tersedia pada server yang terhubung (PGRST202).'
        : status === 401 || code === 'PGRST301' || code === 'PGRST303' ? 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
        : status === 403 || code === '42501' ? 'Akses ditolak. Periksa izin staf.'
        : code === 'P0002' ? 'Data tidak ditemukan.'
        : status === 400 ? 'Permintaan ditolak oleh server. Periksa kriteria dan coba lagi.'
        : 'Layanan belum dapat memuat data. Coba lagi.'
      publish({ status: 'error', description })
    }
    const start = window.setTimeout(() => {
      if (!navigator.onLine) {
        failed()
        return
      }
      void Promise.resolve().then(() => reader(controller.signal))
        .then((data) => publish({ status: 'ready', data }), failed)
    }, debounce)
    const timeout = window.setTimeout(() => {
      publish({ status: 'error', description: 'Waktu tunggu habis. Periksa koneksi dan coba lagi.' })
      controller.abort()
    }, debounce + 12_000)
    return () => {
      controller.abort()
      clearTimeout(start)
      clearTimeout(timeout)
    }
  }, [reader, debounce, attempt, revision])

  const result = !reader ? { status: 'idle' } as const
    : response?.reader === reader && response.attempt === attempt && response.revision === revision ? response.result
    : { status: 'loading' } as const

  return { result, retry: () => setAttempt((value) => value + 1) }
}
