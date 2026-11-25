import { useCallback } from 'react'
import { Button, Card, ProfileAvatar } from '../../shared/ui/primitives'
import type { ContextualApi } from './contextualApi'
import { sameCustomerPhone } from './contextualApi'
import { customerPrimaryContact } from './selection'
import type { Customer } from './selection'
import { useRead } from './useRead'

export function CustomerProfileCard({ customer, getCustomer, vehicleCount, onChange, onEdit,
  label = 'Pelanggan terpilih', serviceDetail = false }: {
  customer: Customer
  getCustomer?: ContextualApi['getCustomer']
  vehicleCount?: number
  label?: string
  serviceDetail?: boolean
  onChange?: () => void
  onEdit?: () => void
}) {
  const { id, address, whatsappPhone } = customer
  const load = useCallback(async (signal: AbortSignal) => {
    const detail = await getCustomer?.(id, signal)
    if (!detail || detail.id !== id) throw new Error('Identitas pelanggan berbeda')
    return detail
  }, [getCustomer, id])
  const { result, retry } = useRead(getCustomer && (address === undefined || whatsappPhone === undefined) ? load : null)
  const profile = result.status === 'ready' ? result.data : customer
  const primaryPhone = customerPrimaryContact(profile)

  return (
    <Card className="customer-profile">
      <ProfileAvatar name={profile.name} />
      <div className="customer-profile-details">
        <p className="text-xs font-semibold text-action">{label}</p>
        <p className="font-bold">{profile.name}</p>
        {serviceDetail ? <>
          {result.status === 'loading' && <p className="subheading" role="status">Memuat profil pelanggan…</p>}
          {primaryPhone && <p className="subheading">{primaryPhone}</p>}
        </> : <>
          {profile.phone && <p className="subheading">Tel. {profile.phone}</p>}
          {profile.whatsappPhone && !sameCustomerPhone(profile.whatsappPhone, profile.phone ?? '') &&
            <p className="subheading">WA {profile.whatsappPhone}</p>}
        </>}
        {profile.address && <p className="subheading">{profile.address}</p>}
        {!serviceDetail && vehicleCount !== undefined && <p className="subheading">{vehicleCount.toLocaleString('id-ID')} kendaraan aktif</p>}
        {result.status === 'error' && <p className="subheading" role="status">Detail pelanggan gagal dimuat. {result.description}
          <Button variant="text" onClick={retry}>Coba lagi</Button>
        </p>}
      </div>
      {(onEdit || onChange) && <div className="flex flex-wrap gap-x-2">
        {onEdit && <Button variant="text" onClick={onEdit}>Edit Pelanggan</Button>}
        {onChange && <Button variant="text" onClick={onChange}>Ganti Pelanggan</Button>}
      </div>}
    </Card>
  )
}
