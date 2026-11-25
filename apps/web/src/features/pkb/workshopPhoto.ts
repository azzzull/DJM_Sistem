import { workshopRecordLimits } from './serviceJobsApi'

export const workshopPhotoTypes = ['image/jpeg', 'image/png', 'image/webp']
export const workshopPhotoInputBytes = 12 * 1024 * 1024

export class WorkshopPhotoError extends Error {}

export async function prepareWorkshopPhoto(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  let image: ImageBitmap
  try {
    image = await createImageBitmap(file)
  } catch {
    throw new WorkshopPhotoError(`Foto ${file.name} tidak dapat dibuka. Pilih berkas gambar yang valid.`)
  }

  try {
    signal.throwIfAborted()
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new WorkshopPhotoError('Foto tidak dapat diproses pada perangkat ini.')
    for (const { dimension, quality } of [
      { dimension: 1280, quality: 0.82 }, { dimension: 1024, quality: 0.72 }, { dimension: 768, quality: 0.64 },
    ]) {
      const scale = Math.min(1, dimension / Math.max(image.width, image.height))
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      signal.throwIfAborted()
      if (!jpeg || jpeg.type !== 'image/jpeg' || jpeg.size > workshopRecordLimits.photoBytes) continue
      const bytes = new Uint8Array(await jpeg.arrayBuffer())
      signal.throwIfAborted()
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary)
    }
    throw new WorkshopPhotoError(`Foto ${file.name} tidak dapat disimpan dalam batas ukuran.`)
  } finally {
    image.close()
  }
}
