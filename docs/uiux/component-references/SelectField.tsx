import * as React from 'react';
import * as Select from '@radix-ui/react-select';

export type SelectOption = { value: string; label: string; disabled?: boolean };

type Props = {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  name?: string;
};

/** Reusable select for all DJM forms. Radix handles focus, keyboard and portal. */
export function SelectField({label,value,onValueChange,options,placeholder='Pilih',disabled,name}:Props) {
  const labelId = React.useId();
  return (
    <div className="djm-field">
      <span id={labelId} className="djm-field__label">{label}</span>
      <Select.Root name={name} value={value || undefined} onValueChange={onValueChange} disabled={disabled}>
        <Select.Trigger className="djm-select-trigger" aria-labelledby={labelId}>
          <Select.Value placeholder={placeholder}/>
          <Select.Icon aria-hidden="true">⌄</Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="djm-select-content" position="popper" sideOffset={6} collisionPadding={12}>
            <Select.ScrollUpButton className="djm-select-scroll">⌃</Select.ScrollUpButton>
            <Select.Viewport className="djm-select-viewport">
              {options.map(option=>(
                <Select.Item key={option.value} value={option.value} disabled={option.disabled} className="djm-select-item">
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator aria-hidden="true">✓</Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
            <Select.ScrollDownButton className="djm-select-scroll">⌄</Select.ScrollDownButton>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
