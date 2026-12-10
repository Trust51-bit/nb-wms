import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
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
const SHOWN_FIELDS = ['tipo', 'stato', 'id_unita_prodotto', 'quantita', 'motivo_blocco', 'motivo'];
const TYPE_IN = { value: 'ADJUSTMENT_IN', label: t.rettificaIn };
const TYPE_OUT = { value: 'ADJUSTMENT_OUT', label: t.rettificaOut };
const STATE_OPTIONS = Object.entries(testi.stati).map(([value, label]) => ({ value, label }));
const REASON_OPTIONS = testi.motiviBlocco.map((m) => ({ value: m.codice, label: m.etichetta }));

type Draft = { body: Record<string, unknown>; summary: string };

export function AdjustAuthorized({ row, onClose, onDone }: PanelProps<GiacenzaRow>) {
  const command = useCommand('adjust-authorized', onDone);
  const article = articleOf(row);
  const serial = article.serializzato === 1;
  // A serial unit that is in stock can only be taken out: bringing one in needs the receiving flow.
  const [tipo, setTipo] = useState(serial ? TYPE_OUT.value : TYPE_IN.value);
  const [stato, setStato] = useState<string>(row.stato_stock);
  const [unit, setUnit] = useState<number | null>(null);
  const [quantity, setQuantity] = useState('');
  const [motivo, setMotivo] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [draft, setDraft] = useState<Draft | null>(null);

  // The block reason is needed exactly when the adjustment brings stock in as `bloccato`.
  const [serverAskedBlockReason, setServerAskedBlockReason] = useState(false);
  if (!serverAskedBlockReason && command.fieldErrors.motivo_blocco !== undefined) {
    setServerAskedBlockReason(true);
  }
  const needsBlockReason = tipo === 'ADJUSTMENT_IN' && stato === 'bloccato';

  const review = () => {
    const found: Record<string, string> = {};
    const qty = serial ? { ok: true as const, value: 1 } : parseQuantity(quantity);
    if (!qty.ok) found.quantita = qty.message;
    if (serial && unit === null) found.id_unita_prodotto = t.errori.esemplare;
    if (!hasReason(motivo)) found.motivo = reasonError;
    if (needsBlockReason && blockReason === '') found.motivo_blocco = t.errori.motivoBlocco;
    setProblems(found);
    if (!qty.ok || Object.keys(found).length > 0) return;
    setDraft({
      summary: t.rettificaConferma(
        tipo,
        formatQty(qty.value),
        row.articolo_codice,
        row.codice_ubicazione,
      ),
      body: {
        tipo,
        id_articolo: row.id_articolo,
        ...(serial && unit !== null ? { id_unita_prodotto: unit } : {}),
        quantita: qty.value,
        id_ubicazione: row.id_ubicazione,
        stato,
        motivo: motivo.trim(),
        ...(needsBlockReason ? { motivo_blocco: blockReason } : {}),
      },
    });
  };

  const confirm = async () => {
    if (draft === null) return;
    const done = await command.submit(draft.body);
    if (!done) setDraft(null); // show the server's message in the panel
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  return (
    <>
      <ActionPanel
        title={t.rettificaTitolo}
        pending={command.pending}
        error={panelError(command, SHOWN_FIELDS)}
        onSubmit={review}
        onClose={onClose}
        submitLabel={t.rettifica}
      >
        <ArticlePicker value={article} onChange={() => {}} locked />
        <Recap
          items={[
            [t.ubicazione, row.codice_ubicazione],
            [t.stato, testi.stati[row.stato_stock] ?? row.stato_stock],
            [t.inGiacenza, formatQty(row.quantita)],
          ]}
        />
        <ChoiceSelect
          label={t.rettificaTipo}
          value={tipo}
          onChange={setTipo}
          options={serial ? [TYPE_OUT] : [TYPE_IN, TYPE_OUT]}
          error={msg('tipo')}
        />
        <ChoiceSelect
          label={t.stato}
          value={stato}
          onChange={setStato}
          options={STATE_OPTIONS}
          error={msg('stato')}
        />
        {serial ? (
          <UnitSelect
            idArticolo={row.id_articolo}
            idUbicazione={tipo === 'ADJUSTMENT_OUT' ? row.id_ubicazione : null}
            stato={tipo === 'ADJUSTMENT_OUT' ? stato : null}
            value={unit}
            onChange={setUnit}
            error={msg('id_unita_prodotto')}
          />
        ) : (
          <QuantityField value={quantity} onChange={setQuantity} error={msg('quantita')} />
        )}
        {needsBlockReason || serverAskedBlockReason ? (
          <ChoiceSelect
            label={t.motivoBlocco}
            value={blockReason}
            onChange={setBlockReason}
            options={REASON_OPTIONS}
            placeholder={t.scegliMotivoBlocco}
            error={msg('motivo_blocco')}
          />
        ) : null}
        <TextAreaField
          label={t.motivo}
          value={motivo}
          onChange={setMotivo}
          hint={t.motivoHint}
          error={msg('motivo')}
        />
      </ActionPanel>
      <ConfirmDialog
        open={draft !== null}
        title={t.rettificaConfermaTitolo}
        text={draft?.summary ?? ''}
        confirmLabel={t.rettificaConfermaBtn}
        pending={command.pending}
        onConfirm={() => void confirm()}
        onCancel={() => setDraft(null)}
      />
    </>
  );
}
