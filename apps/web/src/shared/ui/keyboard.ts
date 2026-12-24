/** Isian yang memunculkan keyboard di HP. */
const typingField = 'input:not([type="checkbox"], [type="radio"], [type="file"], [type="button"], [type="submit"], [readonly], :disabled), textarea:not([readonly], :disabled), [contenteditable="true"]'

export function focusedTypingField() {
  const field = document.activeElement
  return field instanceof HTMLElement && field.matches(typingField) ? field : null
}

/** Selisih tinggi layar yang dianggap sebagai keyboard, bukan bilah alamat browser. */
export const keyboardThreshold = 80
// Tinggi maksimal daftar pilihan combobox (max-h-52) beserta jaraknya.
const optionsSpace = 216

/** Gulir `scroller` agar isian, beserta label dan pesannya bila muat, terlihat di atas keyboard. */
export function revealField(field: HTMLElement, scroller: HTMLElement) {
  const viewport = window.visualViewport
  const style = getComputedStyle(scroller)
  const area = scroller.getBoundingClientRect()
  const viewTop = viewport?.offsetTop ?? 0
  const viewBottom = viewTop + (viewport?.height ?? window.innerHeight)
  const top = Math.max(area.top + (parseFloat(style.scrollPaddingBlockStart) || 0), viewTop)
  const bottom = Math.min(area.bottom, viewBottom) - (parseFloat(style.scrollPaddingBlockEnd) || 0)
  const own = field.getBoundingClientRect()
  const group = field.closest('.form-field')?.getBoundingClientRect()
  // Pencarian menampilkan pilihan atau hasil di bawah isian, jadi sisakan ruang untuknya.
  const extra = field.matches('[role="combobox"], [type="search"]') ? optionsSpace : 0
  const start = group && own.bottom - group.top <= bottom - top ? group.top : own.top
  const end = Math.max(own.bottom + extra, group && group.bottom - start <= bottom - top ? group.bottom : own.bottom)
  // Bila tidak muat seluruhnya, awal isian yang diutamakan.
  const move = start < top ? start - top : end > bottom ? Math.min(end - bottom, start - top) : 0
  if (Math.abs(move) >= 1) scroller.scrollBy({ top: move > 0 ? Math.ceil(move) : Math.floor(move), behavior: 'instant' })
}
