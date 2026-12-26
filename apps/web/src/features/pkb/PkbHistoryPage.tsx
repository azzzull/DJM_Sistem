import { useState } from 'react'
import { Search } from 'lucide-react'
import { PageBackLink } from '../../shared/ui/PageBackLink'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Card, FormField, Input } from '../../shared/ui/primitives'
import { PkbList } from './PkbList'

/** Riwayat servis: PKB yang sudah selesai atau dibatalkan. */
export default function PkbHistoryPage() {
  const [query, setQuery] = useState('')
  return <>
    <PageBackLink to="/servis">Kembali ke Servis</PageBackLink>
    <PageHeader title="Riwayat Servis" description="PKB yang sudah selesai atau dibatalkan." />
    <div className="toolbar">
      <div className="search-field">
        <Search size={16} aria-hidden="true" />
        <FormField label="Cari riwayat servis" labelHidden>
          {(props) => <Input {...props} type="search" placeholder="Cari nomor PKB, plat, atau pelanggan" value={query} onChange={(event) => setQuery(event.target.value)} />}
        </FormField>
      </div>
    </div>
    <Card>
      <div className="card-heading"><h2>Servis selesai</h2></div>
      <PkbList key={query.trim()} query={query.trim()} status="" scope="history" />
    </Card>
  </>
}
