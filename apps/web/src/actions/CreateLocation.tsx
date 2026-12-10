import { useState } from 'react';
import { CSV_LOCATION_TYPES } from '../locations.js';
import { testi } from '../testi.js';
import { ActionPanel } from './ActionPanel.js';
import { fieldMessage, type Problems, panelError } from './panelProps.js';
import { ChoiceSelect, SiteSelect, useSites } from './pickers.js';
import { TextField } from './TextField.js';
import { useCommand } from './useCommand.js';

const t = testi.ubicazioni;
const MAX_CODE = 64;
const MAX_DESCRIPTION = 500;

export const LOCATION_TYPE_OPTIONS = CSV_LOCATION_TYPES.map((value) => ({
  value,
  label: t.tipi[value] ?? value,
}));

type RackKey = 'zona' | 'corsia' | 'scaffale' | 'livello' | 'posizione';
const RACK_FIELDS: ReadonlyArray<[RackKey, string]> = [
  ['zona', t.zona],
  ['corsia', t.corsia],
  ['scaffale', t.scaffale],
  ['livello', t.livello],
  ['posizione', t.posizione],
];
const SHOWN_FIELDS = ['id_sede', 'codice', 'descrizione', 'tipo'];

export function CreateLocation({
  defaultSite,
  onClose,
  onDone,
}: {
  defaultSite: number | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const command = useCommand('create-location', onDone);
  const sites = useSites();
  const [site, setSite] = useState<number | null>(defaultSite);
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState('');
  const [rack, setRack] = useState<Record<RackKey, string>>({
    zona: '',
    corsia: '',
    scaffale: '',
    livello: '',
    posizione: '',
  });
  const [problems, setProblems] = useState<Problems>({});

  const submit = () => {
    const found: Record<string, string> = {};
    if (site === null) found.id_sede = testi.azioni.errori.sede;
    if (code.trim() === '') found.codice = t.erroreCodice;
    else if (code.trim().length > MAX_CODE) found.codice = t.erroreCodiceTroppoLungo;
    if (description.trim() === '') found.descrizione = t.erroreDescrizione;
    else if (description.trim().length > MAX_DESCRIPTION)
      found.descrizione = t.erroreDescrizioneLunga;
    if (type === '') found.tipo = t.erroreTipo;
    for (const [key] of RACK_FIELDS) {
      if (rack[key].trim().length > MAX_CODE) found[key] = t.erroreParte;
    }
    setProblems(found);
    if (Object.keys(found).length > 0 || site === null) return;
    const extras = Object.fromEntries(
      RACK_FIELDS.map(([key]) => [key, rack[key].trim()]).filter(([, value]) => value !== ''),
    );
    void command.submit({
      id_sede: site,
      codice: code.trim(),
      descrizione: description.trim(),
      tipo: type,
      ...extras,
    });
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  return (
    <ActionPanel
      title={t.creaTitolo}
      intro={t.creaTesto}
      pending={command.pending}
      error={panelError(command, [...SHOWN_FIELDS, ...RACK_FIELDS.map(([key]) => key)])}
      onSubmit={submit}
      onClose={onClose}
      submitLabel={t.nuova}
    >
      <SiteSelect value={site} onChange={setSite} sites={sites} error={msg('id_sede')} />
      <TextField
        label={t.codice}
        hint={t.codiceHint}
        value={code}
        onChange={setCode}
        error={msg('codice')}
        mono
        maxLength={MAX_CODE * 2}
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
        placeholder={t.scegliTipo}
        options={LOCATION_TYPE_OPTIONS}
        error={msg('tipo')}
      />
      <fieldset className="fieldset">
        <legend className="field-label">{t.posizioneFacoltativa}</legend>
        <div className="field-row">
          {RACK_FIELDS.map(([key, label]) => (
            <TextField
              key={key}
              label={label}
              value={rack[key]}
              onChange={(value) => setRack((current) => ({ ...current, [key]: value }))}
              error={msg(key)}
              mono
              maxLength={MAX_CODE * 2}
            />
          ))}
        </div>
      </fieldset>
    </ActionPanel>
  );
}
