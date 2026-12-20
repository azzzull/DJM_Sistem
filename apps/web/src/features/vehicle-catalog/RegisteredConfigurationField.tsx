import { useCallback } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useRead } from '../pkb/useRead'
import { configurationLabel, useConfigurations } from './configurationApi'
import type { VehicleConfiguration } from './configurationApi'

const unverified = 'unverified'
export const unverifiedConfigurationLabel = 'Konfigurasi Belum Terverifikasi'

export function configurationIncludesYear(configuration: VehicleConfiguration, year: string) {
  if (!/^\d{4}$/.test(year.trim())) return true
  return Number(year) >= (configuration.year_from ?? 1900) && Number(year) <= (configuration.year_to ?? 2200)
}

export function RegisteredConfigurationSummary({ value }: { value: VehicleConfiguration | null }) {
  return <span className="wrap-anywhere">{value
    ? configurationLabel(value, false) + (value.catalog_active ? '' : ' · Katalog nonaktif')
    : unverifiedConfigurationLabel}</span>
}

export function RegisteredConfigurationField({ modelId, year, value, onChange, disabled }: {
  modelId: string; year: string; value: VehicleConfiguration | null
  onChange: (value: VehicleConfiguration | null) => void; disabled: boolean
}) {
  const { api, owner } = useConfigurations()
  const load = useCallback((signal: AbortSignal) => api?.list(signal, modelId) ?? Promise.resolve([]), [api, modelId])
  const read = useRead(api && modelId ? load : null)
  const catalog = read.result.status === 'ready' ? read.result.data : []
  const choices = catalog.filter((item) => item.model_id === modelId && item.catalog_active && configurationIncludesYear(item, year))
  const selectedOnly = value && !choices.some(({ id }) => id === value.id) ? [value] : []
  const emptyHint = catalog.some((item) => item.catalog_active)
    ? 'Tidak ada konfigurasi aktif yang cocok dengan tahun ini.' : 'Model ini belum memiliki konfigurasi aktif.'
  return <div className="grid min-w-0 gap-2">
    <FormField label="Konfigurasi kendaraan" hint={!modelId ? 'Pilih model untuk memuat konfigurasi.' : undefined}>
      {(props) => <SelectField {...props} name="vehicle_configuration" value={value?.id ?? unverified} wrapLabels
        disabled={disabled || !modelId || (read.result.status !== 'ready' && !value)}
        onValueChange={(id) => onChange(choices.find((item) => item.id === id) ?? null)}
        options={[{ value: unverified, label: 'Belum Terverifikasi' }, ...choices.map((item) => ({
          value: item.id, label: configurationLabel(item, false),
        })), ...selectedOnly.map((item) => ({ value: item.id, label: configurationLabel(item, false), disabled: true }))]} />}
    </FormField>
    {value && <p className="field-hint" role="status"><RegisteredConfigurationSummary value={value} /></p>}
    {read.result.status === 'loading' && <LoadingState label="Memuat konfigurasi kendaraan…" />}
    {read.result.status === 'error' && <ErrorState title="Konfigurasi gagal dimuat" description={read.result.description} onRetry={read.retry} />}
    {read.result.status === 'ready' && !choices.length && <p className="field-hint" role="status">{emptyHint}
      {owner && ' Kelola konfigurasi di Master Merek & Model Kendaraan.'}</p>}
  </div>
}
