import { Button, Card } from '../../shared/ui/primitives'

export function OwnershipTransferForm({ customerName, vehicleLabel, onBack }: {
  customerName: string
  vehicleLabel: string
  onBack: () => void
}) {
  return (
    <Card className="grid gap-3 p-4">
      <h3 className="font-bold">Verifikasi perpindahan kepemilikan</h3>
      <p>{vehicleLabel} · Pelanggan tujuan {customerName}</p>
      <p className="subheading">Penyelesaian kepemilikan menunggu P2-04. Hubungi pengelola untuk meninjau kasus ini.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={onBack}>Kembali ke kandidat</Button>
        <Button disabled>Ajukan transfer</Button>
      </div>
    </Card>
  )
}
