import { useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { overnightPath, pkbPath } from '../../app/navigation'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ButtonLink, Card, FormField, Input } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { PkbList } from '../pkb/PkbList'
import type { PkbStatus } from '../pkb/pkbApi'

/** Nilai Radix Select tidak boleh kosong; '' (semua status) dipetakan ke penanda ini. */
const allStatuses = 'all'
const statusFilters: { label: string; status: PkbStatus | '' }[] = [
  { label: 'Semua status', status: '' },
  { label: 'Menunggu estimasi', status: 'diagnosing' },
  { label: 'Menunggu persetujuan', status: 'awaiting_customer_approval' },
  { label: 'Disetujui', status: 'approved' },
  { label: 'Sedang dikerjakan', status: 'in_progress' },
  { label: 'Menunggu sparepart', status: 'waiting_parts' },
  { label: 'Siap diambil', status: 'ready_for_pickup' },
]
const searchLabel = 'Cari plat, pelanggan, atau nomor PKB'

export default function ServicePage() {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<PkbStatus | ''>('')
  const term = query.trim()

  return (
    <>
      <PageHeader title="Pekerjaan Servis" description="Pantau progres kendaraan, estimasi, dan Perintah Kerja Bengkel." action={
        <div className="flex flex-wrap gap-2">
          <ButtonLink to={overnightPath} variant="light">Menginap</ButtonLink>
          <ButtonLink to="/servis/riwayat" variant="light">Riwayat Servis</ButtonLink>
          <ButtonLink to={pkbPath}><Plus size={16} aria-hidden="true" /> Buat PKB</ButtonLink>
        </div>
      } />
      <div className="toolbar">
        <div className="search-field">
          <Search size={16} aria-hidden="true" />
          <FormField label={searchLabel} labelHidden>
            {(props) => <Input {...props} type="search" placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} />}
          </FormField>
        </div>
        <div className="toolbar-select">
          <FormField label="Filter status pekerjaan" labelHidden>
            {(props) => <SelectField {...props} value={status || allStatuses}
              onValueChange={(value) => setStatus(value === allStatuses ? '' : value as PkbStatus)}
              options={statusFilters.map((item) => ({ value: item.status || allStatuses, label: item.label }))} />}
          </FormField>
        </div>
      </div>
      <Card>
        <div className="card-heading"><h2>Daftar pekerjaan</h2></div>
        <PkbList key={JSON.stringify([term, status])} query={term} status={status} scope="active" />
      </Card>
    </>
  )
}
