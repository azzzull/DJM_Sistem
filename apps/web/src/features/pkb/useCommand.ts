import { useEffect, useRef, useState } from 'react'

export function useCommand() {
  const active = useRef<AbortController | null>(null)
  const [pending, setPending] = useState(false)

  useEffect(() => () => { active.current?.abort() }, [])

  async function execute<T>(send: (signal: AbortSignal) => Promise<T>, onSuccess: (data: T) => void, onError: (error: unknown) => void) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      const data = await send(signal)
      signal.throwIfAborted()
      onSuccess(data)
    } catch (error) {
      if (!controller.signal.aborted) onError(error)
    } finally {
      active.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return { pending, execute }
}
