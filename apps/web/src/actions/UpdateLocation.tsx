import { useState } from 'react';
import { Field } from '../components/Field.js';
import type { UbicazioneRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { ActionPanel, Recap } from './ActionPanel.js';
import { LOCATION_TYPE_OPTIONS } from './CreateLocation.js';
import { fieldMessage, type PanelProps, type Problems, panelError } from './panelProps.js';
import { ChoiceSelect } from './pickers.js';
import { TextField } from './TextField.js';
import { useCommand } from './useCommand.js';

const t = testi.ubicazioni;
const SHOWN_FIELDS = ['descrizione', 'tipo', 'attiva', 'bloccata'];
const MAX_DESCRIPTION = 500;

function Checkbox({
  label,
  hint,
  checked,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  error?: string | undefined;
}) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(props) => (
        <input
          {...props}
          type="checkbox"
          className="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
      )}
    </Field>
  );
}

export function UpdateLocation({ row, onClose, onDone }: PanelProps<UbicazioneRow>) {
  const command = useCommand('update-location', onDone);
  const [description, setDescription] = useState(row.descrizione);
  const [type, setType] = useState(row.tipo);
  const [active, setActive] = useState(row.attiva === 1);
  const [blocked, setBlocked] = useState(row.bloccata === 1);
  const [problems, setProblems] = useState<Problems>({});

  const submit = () => {
    const found: Record<string, string> = {};
    const text = description.trim();
    if (text === '') found.descrizione = t.erroreDescrizione;
    else if (text.length > MAX_DESCRIPTION) found.descrizione = t.erroreDescrizioneLunga;
    const changes = {
      ...(text !== row.descrizione ? { descrizione: text } : {}),
      ...(type !== row.tipo ? { tipo: type } : {}),
      ...(active !== (row.attiva === 1) ? { attiva: active } : {}),
      ...(blocked !== (row.bloccata === 1) ? { bloccata: blocked } : {}),
    };
    if (Object.keys(found).length === 0 && Object.keys(changes).length === 0) {
      found.descrizione = t.nessunaModifica;
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    void command.submit({ id_ubicazione: row.id_ubicazione, ...changes });
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  return (
    <ActionPanel
      title={t.modificaTitolo}
      intro={t.modificaTesto}
      pending={command.pending}
      error={panelError(command, SHOWN_FIELDS)}
      onSubmit={submit}
      onClose={onClose}
    >
      <Recap
        items={[
          [
            t.codice,
            <span key="c" className="mono">
              {row.codice}
            </span>,
          ],
          [t.colSede, row.sede_nome],
        ]}
      />
      <TextField
        label={t.descrizione}
        value={description}
        onChange={setDescription}
        error={msg('descrizione')}
        maxLength={MAX_DESCRIPTION * 2}
      />
      <ChoiceSelect
        label={t.tipo}
        value={type}
        onChange={setType}
        options={LOCATION_TYPE_OPTIONS}
        error={msg('tipo')}
      />
      <Checkbox
        label={t.flagAttiva}
        hint={t.flagAttivaHint}
        checked={active}
        onChange={setActive}
        error={msg('attiva')}
      />
      <Checkbox
        label={t.flagBloccata}
        hint={t.flagBloccataHint}
        checked={blocked}
        onChange={setBlocked}
        error={msg('bloccata')}
      />
    </ActionPanel>
  );
}
