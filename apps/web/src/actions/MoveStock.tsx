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
import { ArticlePicker, LocationSelect, UnitSelect, useLocations } from './pickers.js';
import { QuantityField } from './QuantityField.js';
import { parseQuantity } from './quantity.js';
import { useCommand } from './useCommand.js';

const t = testi.azioni;
const SHOWN_FIELDS = ['id_articolo', 'id_ubicazione_a', 'id_unita_prodotto', 'quantita'];

export function MoveStock({ row, onClose, onDone }: PanelProps<GiacenzaRow>) {
  const command = useCommand('move-stock', onDone);
  const locations = useLocations();
  const article = articleOf(row);
  const serial = article.serializzato === 1;
  const [destination, setDestination] = useState<number | null>(null);
  const [unit, setUnit] = useState<number | null>(null);
  const [quantity, setQuantity] = useState('');
  const [problems, setProblems] = useState<Problems>({});

  const validate = (): { body: Record<string, unknown> | null; problems: Problems } => {
    const found: Record<string, string> = {};
    const qty = serial ? { ok: true as const, value: 1 } : parseQuantity(quantity);
    if (!qty.ok) found.quantita = qty.message;
    if (destination === null) found.id_ubicazione_a = t.errori.ubicazioneA;
    else if (destination === row.id_ubicazione) found.id_ubicazione_a = t.errori.stessaUbicazione;
    if (serial && unit === null) found.id_unita_prodotto = t.errori.esemplare;
    if (Object.keys(found).length > 0 || !qty.ok || destination === null) {
      return { body: null, problems: found };
    }
    return {
      problems: found,
      body: {
        id_articolo: row.id_articolo,
        ...(serial && unit !== null ? { id_unita_prodotto: unit } : {}),
        quantita: qty.value,
        id_ubicazione_da: row.id_ubicazione,
        id_ubicazione_a: destination,
        stato: row.stato_stock,
      },
    };
  };

  const submit = () => {
    const result = validate();
    setProblems(result.problems);
    if (result.body !== null) void command.submit(result.body);
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  return (
    <ActionPanel
      title={t.spostaTitolo}
      intro={t.spostaTesto}
      pending={command.pending}
      error={panelError(command, SHOWN_FIELDS)}
      onSubmit={submit}
      onClose={onClose}
    >
      <ArticlePicker value={article} onChange={() => {}} locked error={msg('id_articolo')} />
      <Recap
        items={[
          [t.ubicazioneDa, row.codice_ubicazione],
          [t.stato, testi.stati[row.stato_stock] ?? row.stato_stock],
          [t.inGiacenza, formatQty(row.quantita)],
        ]}
      />
      <LocationSelect
        label={t.ubicazioneA}
        value={destination}
        onChange={setDestination}
        locations={locations}
        error={msg('id_ubicazione_a')}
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
    </ActionPanel>
  );
}
