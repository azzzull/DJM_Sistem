const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function parseUniversalIds(data: unknown): string[] {
  if (!Array.isArray(data) || data.some((id) => typeof id !== 'string' || !idPattern.test(id))) {
    throw new Error('Respons sparepart universal tidak valid.')
  }
  return data as string[]
}
