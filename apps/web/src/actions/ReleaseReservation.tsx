import { useState } from 'react';
import { formatQty } from '../format.js';
import type { RiservaRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { ActionPanel, Recap } from './ActionPanel.js';
import { fieldMessage, type PanelProps, panelError } from './panelProps.js';
import { TextAreaField } from './QuantityField.js';
import { useCommand } from './useCommand.js';

const t = testi.riserve;
const SHOWN_FIELDS = ['motivo'];

export function ReleaseReservation({ row, onClose, onDone }: PanelProps<RiservaRow>) {
  const command = useCommand('release-reservation', onDone);
  const [reason, setReason] = useState('');

  const submit = () => {
    const text = reason.trim();
    void command.submit({ id_riserva: row.id_riserva, ...(text === '' ? {} : { motivo: text }) });
  };

  return (
    <ActionPanel
      title={t.rilasciaTitolo}
      intro={t.rilasciaTesto}
      pending={command.pending}
      error={panelError(command, SHOWN_FIELDS)}
      onSubmit={submit}
      onClose={onClose}
      submitLabel={t.rilasciaConferma}
    >
      <Recap
        items={[
          [
            testi.azioni.articolo,
            <span key="a">
              <span className="mono">{row.articolo_codice}</span> {row.articolo_descrizione}
            </span>,
          ],
          [t.colSede, row.sede_nome],
          [t.colQuantita, formatQty(row.quantita)],
          [t.colOrdine, row.ordine_codice ?? t.senzaOrdine],
        ]}
      />
      <TextAreaField
        label={t.rilasciaMotivo}
        value={reason}
        onChange={setReason}
        error={fieldMessage({}, command.fieldErrors, 'motivo')}
      />
    </ActionPanel>
  );
}
