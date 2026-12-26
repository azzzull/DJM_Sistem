import { useCallback, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'

/** Alamat tiap entri riwayat sejak aplikasi dimuat, menurut nomor urut React Router. */
const pages: string[] = []
const position = () => (window.history.state as { idx?: number } | null)?.idx ?? 0

/** Aplikasi terpasang yang dibuka langsung di halaman dalam (mis. dari notifikasi) mendapat Beranda di belakangnya,
 *  sehingga tombol back HP tidak langsung menutup aplikasi. */
export function seedHomeEntry() {
  const { pathname, search, hash } = window.location
  const installed = window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (!installed || window.history.state !== null || pathname === '/' || pathname === '/masuk') return
  window.history.replaceState({ idx: 0 }, '', '/')
  window.history.pushState({ idx: 1 }, '', pathname + search + hash)
  pages[0] = '/'
}

/** Dipasang sekali di App. */
export function usePageHistory() {
  const { key, pathname, search } = useLocation()
  useEffect(() => {
    pages.length = position()
    pages[position()] = pathname + search
  }, [key, pathname, search])
}

/** Tombol kembali: mundur bila halaman tujuan memang yang sebelumnya, selain itu mengganti halaman ini.
 *  Riwayat tidak bertambah, jadi tombol back HP tidak berputar ke halaman yang baru ditinggalkan. */
export function useGoBack() {
  const navigate = useNavigate()
  return useCallback((to: string) => {
    const previous = pages[position() - 1]
    if (previous !== undefined && (previous === to || previous.split('?')[0] === to)) void navigate(-1)
    else void navigate(to, { replace: true })
  }, [navigate])
}
