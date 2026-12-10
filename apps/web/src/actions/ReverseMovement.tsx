import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { formatDateTime, formatQty } from '../format.js';
import type { MovimentoRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { ActionPanel, Recap } from './ActionPanel.js';
import { fieldMessage, type PanelProps, type Problems, panelError } from './panelProps.js';
import { ChoiceSelect } from './pickers.js';
import { hasReason, reasonError, TextAreaField } from './QuantityField.js';
import { useCommand } from './useCommand.js';

const t = testi.azioni;
const SHOWN_FIELDS = ['motivo_blocco', 'motivo'];
const REASON_OPTIONS = testi.motiviBlocco.map((m) => ({ value: m.codice, label: m.etichetta }));

export function ReverseMovement({ row, onClose, onDone }: PanelProps<MovimentoRow>) {
  const command = useCommand('reverse-movement', onDone);
  const [motivo, setMotivo] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [confirming, setConfirming] = useState(false);

  // The server says when the stock goes back to `bloccato`: only then the reason is asked for.
  // Once asked it stays: the select must not vanish when the next attempt clears the errors.
  const [blockReasonAsked, setBlockReasonAsked] = useState(false);
  if (!blockReasonAsked && command.fieldErrors.motivo_blocco !== undefined) {
    setBlockReasonAsked(true);
  }

  const review = () => {
    const found: Record<string, string> = {};
    if (!hasReason(motivo)) found.motivo = reasonError;
    if (blockReasonAsked && blockReason === '') found.motivo_blocco = t.errori.motivoBlocco;
    setProblems(found);
    if (Object.keys(found).length === 0) setConfirming(true);
  };

  const confirm = async () => {
    const done = await command.submit({
      id_movimento: row.id_movimento,
      motivo: motivo.trim(),
      ...(blockReasonAsked ? { motivo_blocco: blockReason } : {}),
    });
    if (!done) setConfirming(false); // the error (and the block-reason field) appear in the panel
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  return (
    <>
      <ActionPanel
        title={t.stornaTitolo}
        intro={t.stornaTesto}
        pending={command.pending}
        error={panelError(command, SHOWN_FIELDS)}
        onSubmit={review}
        onClose={onClose}
        submitLabel={t.storna}
        danger
      >
        <Recap
          items={[
            [testi.movimenti.colId, row.id_movimento],
            [testi.movimenti.colData, formatDateTime(row.registrato_il)],
            [testi.movimenti.colTipo, testi.movimentiTipi[row.tipo] ?? row.tipo],
            [
              testi.movimenti.colArticolo,
              <span key="a">
                <strong className="mono">{row.articolo_codice}</strong> {row.articolo_descrizione}
              </span>,
            ],
            [testi.movimenti.colQuantita, formatQty(row.quantita)],
            [
              testi.movimenti.colPercorso,
              `${row.ubicazione_da_codice ?? '—'} → ${row.ubicazione_a_codice ?? '—'}`,
            ],
          ]}
        />
        {blockReasonAsked ? (
          <ChoiceSelect
            label={t.motivoBlocco}
            value={blockReason}
            onChange={setBlockReason}
            options={REASON_OPTIONS}
            placeholder={t.scegliMotivoBlocco}
            hint={t.stornaMotivoBloccoHint}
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
        open={confirming}
        title={t.stornaConfermaTitolo}
        text={t.stornaConferma(row.id_movimento)}
        confirmLabel={t.stornaConfermaBtn}
        danger
        pending={command.pending}
        onConfirm={() => void confirm()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
