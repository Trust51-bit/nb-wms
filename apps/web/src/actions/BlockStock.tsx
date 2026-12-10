import { useState } from 'react';
import { formatQty } from '../format.js';
import type { GiacenzaRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { ActionPanel, Recap } from './ActionPanel.js';
import {
  articleOf,
  fieldMessage,
  type PanelProps,
  type Problems,
  panelError,
} from './panelProps.js';
import { ArticlePicker, ChoiceSelect, UnitSelect } from './pickers.js';
import { hasReason, QuantityField, reasonError, TextAreaField } from './QuantityField.js';
import { parseQuantity } from './quantity.js';
import { useCommand } from './useCommand.js';

const t = testi.azioni;
const SHOWN_FIELDS = ['id_unita_prodotto', 'quantita', 'motivo_blocco', 'nota'];
const REASON_OPTIONS = testi.motiviBlocco.map((m) => ({ value: m.codice, label: m.etichetta }));

export function BlockStock({ row, onClose, onDone }: PanelProps<GiacenzaRow>) {
  const command = useCommand('block-stock', onDone);
  const article = articleOf(row);
  const serial = article.serializzato === 1;
  const [unit, setUnit] = useState<number | null>(null);
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<Problems>({});

  const submit = () => {
    const found: Record<string, string> = {};
    const qty = serial ? { ok: true as const, value: 1 } : parseQuantity(quantity);
    if (!qty.ok) found.quantita = qty.message;
    if (serial && unit === null) found.id_unita_prodotto = t.errori.esemplare;
    if (reason === '') found.motivo_blocco = t.errori.motivoBlocco;
    if (!hasReason(note)) found.nota = reasonError;
    setProblems(found);
    if (!qty.ok || Object.keys(found).length > 0) return;
    void command.submit({
      id_articolo: row.id_articolo,
      ...(serial && unit !== null ? { id_unita_prodotto: unit } : {}),
      quantita: qty.value,
      id_ubicazione: row.id_ubicazione,
      stato_da: row.stato_stock,
      motivo_blocco: reason,
      nota: note.trim(),
    });
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  return (
    <ActionPanel
      title={t.bloccaTitolo}
      pending={command.pending}
      error={panelError(command, SHOWN_FIELDS)}
      onSubmit={submit}
      onClose={onClose}
      submitLabel={t.blocca}
    >
      <ArticlePicker value={article} onChange={() => {}} locked />
      <Recap
        items={[
          [t.ubicazione, row.codice_ubicazione],
          [t.stato, testi.stati[row.stato_stock] ?? row.stato_stock],
          [t.inGiacenza, formatQty(row.quantita)],
        ]}
      />
      {serial ? (
        <UnitSelect
          idArticolo={row.id_articolo}
          idUbicazione={row.id_ubicazione}
          stato={row.stato_stock}
          value={unit}
          onChange={setUnit}
          error={msg('id_unita_prodotto')}
        />
      ) : (
        <QuantityField value={quantity} onChange={setQuantity} error={msg('quantita')} />
      )}
      <ChoiceSelect
        label={t.motivoBlocco}
        value={reason}
        onChange={setReason}
        options={REASON_OPTIONS}
        placeholder={t.scegliMotivoBlocco}
        error={msg('motivo_blocco')}
      />
      <TextAreaField
        label={t.nota}
        value={note}
        onChange={setNote}
        hint={t.notaHint}
        error={msg('nota')}
      />
    </ActionPanel>
  );
}
