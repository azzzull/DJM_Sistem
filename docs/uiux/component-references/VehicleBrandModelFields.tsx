import * as React from 'react';
import { SelectField, type SelectOption } from './SelectField';

type Brand = { id: string; name: string; models: {id:string;name:string}[] };
type Props = {
  catalog: Brand[];
  brandId: string;
  modelId: string;
  onChange: (value: {brandId: string; modelId: string}) => void;
};

/** Pass catalog fetched from Supabase RPC public.djm_list_vehicle_catalog(). */
export function VehicleBrandModelFields({catalog,brandId,modelId,onChange}:Props) {
  const brandOptions:SelectOption[] = catalog.map(b=>({value:b.id,label:b.name}));
  const models = React.useMemo(()=>catalog.find(b=>b.id===brandId)?.models||[],[catalog,brandId]);
  const modelOptions:SelectOption[] = models.map(m=>({value:m.id,label:m.name}));

  return (
    <div className="djm-two-fields">
      <SelectField label="Merek Mobil" name="brand_id" value={brandId} options={brandOptions}
        onValueChange={nextBrand=>onChange({brandId:nextBrand,modelId:''})} placeholder="Pilih merek"/>
      <SelectField label="Model Mobil" name="model_id" value={modelId} options={modelOptions}
        onValueChange={nextModel=>onChange({brandId,modelId:nextModel})}
        placeholder={brandId?'Pilih model':'Pilih merek dulu'} disabled={!brandId}/>
    </div>
  );
}
