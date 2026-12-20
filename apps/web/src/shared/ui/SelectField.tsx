import * as Select from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { useContext } from 'react'
import type { ComponentProps } from 'react'
import { DialogPortal } from './dialog-portal'

export type SelectOption = { value: string; label: string; disabled?: boolean }

type SelectFieldProps = Pick<
  ComponentProps<typeof Select.Root>, 'value' | 'onValueChange' | 'name' | 'required' | 'disabled'
> & Pick<ComponentProps<typeof Select.Trigger>, 'id' | 'aria-describedby' | 'aria-invalid' | 'aria-label'> & {
  options: readonly SelectOption[]
  placeholder?: string
  wrapLabels?: boolean
}

export function SelectField({
  id, options, placeholder = 'Pilih opsi', value, onValueChange, name, required, disabled, wrapLabels, ...aria
}: SelectFieldProps) {
  const portalHost = useContext(DialogPortal)
  return (
    <Select.Root value={value} onValueChange={onValueChange} name={name} required={required} disabled={disabled}>
      <Select.Trigger {...aria} id={id} className={wrapLabels ? 'field-control select-trigger wrap-anywhere' : 'field-control select-trigger'}>
        <Select.Value placeholder={placeholder} />
        <Select.Icon asChild><ChevronDown size={16} aria-hidden="true" /></Select.Icon>
      </Select.Trigger>
      {portalHost !== null && (
        <Select.Portal container={portalHost}>
          <Select.Content className="select-menu" position="popper" sideOffset={5} collisionPadding={8}>
            <Select.ScrollUpButton className="select-scroll"><ChevronUp size={15} aria-hidden="true" /></Select.ScrollUpButton>
            <Select.Viewport className="select-viewport">
              {options.map(({ value, label, disabled }) => (
                <Select.Item key={value} value={value} disabled={disabled} className="select-option">
                  <Select.ItemText className={wrapLabels ? 'wrap-anywhere' : undefined}>{label}</Select.ItemText>
                  <Select.ItemIndicator><Check size={16} aria-hidden="true" /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
            <Select.ScrollDownButton className="select-scroll"><ChevronDown size={15} aria-hidden="true" /></Select.ScrollDownButton>
          </Select.Content>
        </Select.Portal>
      )}
    </Select.Root>
  )
}
