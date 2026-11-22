import * as React from 'react';

type Props = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
};

/** Native <dialog> for focus trapping, Escape/backdrop support without extra modal lib. */
export function ModalDialog({open,title,onClose,children}:Props) {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(()=>{
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  },[open]);
  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className="djm-dialog"
      onCancel={(event)=>{event.preventDefault();onClose();}}
      onClick={event=>{if(event.target===event.currentTarget)onClose();}}>
      <div className="djm-dialog__panel">
        <header className="djm-dialog__header"><h2 id={titleId}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Tutup">×</button></header>
        {children}
      </div>
    </dialog>
  );
}
