declare const __DJM_BUILD_ID__: string

const dirty = new WeakSet<HTMLFormElement>()
const listeners = new Set<() => void>()
let requests = 0
let registration: ServiceWorkerRegistration | undefined
let updateAvailable = false

export function trackAppRequest(request: Promise<Response>) {
  requests++
  return request.finally(() => { requests-- })
}

export function subscribeToUpdate(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function updateIsAvailable() { return updateAvailable }

function send(worker: ServiceWorker, message: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = window.setTimeout(() => {
      channel.port1.close()
      reject(new Error('Service worker tidak merespons.'))
    }, 4000)
    channel.port1.onmessage = ({ data }) => {
      window.clearTimeout(timer)
      channel.port1.close()
      resolve(data)
    }
    worker.postMessage(message, [channel.port2])
  })
}

function publish(available: boolean) {
  if (available === updateAvailable) return
  updateAvailable = available
  listeners.forEach((listener) => listener())
}

async function inspectWorker() {
  // Pemasangan pertama juga sempat `waiting`; itu pembaruan hanya bila sudah ada versi aktif.
  if (registration?.waiting && registration.active) { publish(true); return }
  const active = navigator.serviceWorker.controller
  if (!active) return
  const build = await send(active, 'DJM_RELEASE').catch(() => null)
  if (typeof build === 'string') publish(Boolean(registration?.waiting) || build !== __DJM_BUILD_ID__)
}

function recordEdit(event: Event) {
  const target = event.target
  const form = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement
    ? target.form : target instanceof HTMLElement ? target.closest('form') : null
  if (form) dirty.add(form)
}

function unsafeToReload() {
  return requests > 0 || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], form[aria-busy="true"]') !== null
    || Array.from(document.forms).some((form) => dirty.has(form))
}

function waitForActivation(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (activated: boolean) => {
      window.clearTimeout(timer)
      worker.removeEventListener('statechange', check)
      resolve(activated)
    }
    const check = () => {
      if (worker.state === 'activated') finish(true)
      if (worker.state === 'redundant') finish(false)
    }
    const timer = window.setTimeout(() => finish(false), 10_000)
    worker.addEventListener('statechange', check)
    check()
  })
}

export async function refreshToUpdate() {
  if (!navigator.onLine) return 'Sambungkan internet untuk memperbarui DJM.'
  if (unsafeToReload()) return 'Selesaikan pekerjaan dan tutup formulir sebelum memuat ulang.'

  const waiting = registration?.waiting
  if (waiting) {
    const answer = await send(waiting, 'DJM_ACTIVATE').catch(() => null)
    if (answer === 'other-tabs') return 'Selesaikan pekerjaan di tab DJM lain dan tutup tab tersebut, lalu coba lagi.'
    if (answer !== 'activating' || !await waitForActivation(waiting)) return 'Pembaruan belum siap. Coba lagi.'
  }
  if (unsafeToReload()) return 'Selesaikan pekerjaan dan tutup formulir sebelum memuat ulang.'
  window.location.reload()
  return ''
}

export function startPwa() {
  document.documentElement.dataset.djmBuild = __DJM_BUILD_ID__
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  document.addEventListener('input', recordEdit, true)
  document.addEventListener('change', recordEdit, true)
  document.addEventListener('submit', recordEdit, true)
  document.addEventListener('reset', (event) => {
    if (event.target instanceof HTMLFormElement) dirty.delete(event.target)
  }, true)

  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((registered) => {
    registration = registered
    const watchInstall = () => {
      registered.installing?.addEventListener('statechange', () => { void inspectWorker() })
    }
    registered.addEventListener('updatefound', watchInstall)
    navigator.serviceWorker.addEventListener('controllerchange', () => { void inspectWorker() })
    const check = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void registered.update().catch(() => undefined).then(inspectWorker)
      }
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    window.setInterval(check, 60_000)
    watchInstall()
    void inspectWorker()
  }).catch(() => undefined)
}
