import { useMemo, useState } from 'react';
import { generatedTotal, MAX_LOCATIONS_PER_CALL, previewGeneratedCodes } from '../locations.js';
import { testi } from '../testi.js';
import { ActionPanel } from './ActionPanel.js';
import { LOCATION_TYPE_OPTIONS } from './CreateLocation.js';
import { fieldMessage, type Problems, panelError } from './panelProps.js';
import { ChoiceSelect, SiteSelect, useSites } from './pickers.js';
import { TextField } from './TextField.js';
import { useCommand } from './useCommand.js';

const GENERATE_FIELDS = ['id_sede', 'tipo', 'zona', 'corsie', 'scaffali', 'livelli', 'posizioni'];

const t = testi.ubicazioni;
const MAX_PART = 64;
const MAX_CODE = 64;
const SEPARATORS = /[\s,;]+/;
const MIN_SHELF = 1;
const MAX_SHELF = 99;
const PREVIEW = 10;
const CODE_JOINERS = 4;
const SHELF_DIGITS = 2;

export type GenerateResult = { creati: number; saltati: string[] };

const listOf = (text: string): string[] => text.split(SEPARATORS).filter((p) => p !== '');
const longest = (parts: readonly string[]) => Math.max(0, ...parts.map((p) => p.length));

/** Whole number in range, or null for anything else (empty, decimals, text). */
function shelfNumber(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const value = Number(text);
  return value >= MIN_SHELF && value <= MAX_SHELF ? value : null;
}

export function GenerateLocations({
  defaultSite,
  onClose,
  onDone,
}: {
  defaultSite: number | null;
  onClose: () => void;
  onDone: (result: GenerateResult) => void;
}) {
  const command = useCommand('generate-locations', (result) => onDone(result as GenerateResult));
  const sites = useSites();
  const [site, setSite] = useState<number | null>(defaultSite);
  const [type, setType] = useState('stoccaggio');
  const [zone, setZone] = useState('');
  const [aisles, setAisles] = useState('');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('');
  const [levels, setLevels] = useState('');
  const [positions, setPositions] = useState('');
  const [problems, setProblems] = useState<Problems>({});

  const params = useMemo(
    () => ({
      zona: zone,
      corsie: listOf(aisles),
      scaffali: { da: shelfNumber(from) ?? 0, a: shelfNumber(to) ?? 0 },
      livelli: listOf(levels),
      posizioni: listOf(positions),
    }),
    [zone, aisles, from, to, levels, positions],
  );
  const total = generatedTotal(params);
  const codes = previewGeneratedCodes(params, PREVIEW);
  const tooMany = total > MAX_LOCATIONS_PER_CALL;

  const validate = (): Record<string, string> => {
    const found: Record<string, string> = {};
    if (site === null) found.id_sede = testi.azioni.errori.sede;
    if (zone.trim() === '') found.zona = t.erroreZona;
    if (params.corsie.length === 0) found.corsie = t.erroreCorsie;
    if (params.livelli.length === 0) found.livelli = t.erroreLivelli;
    if (params.posizioni.length === 0) found.posizioni = t.errorePosizioni;
    const start = shelfNumber(from);
    const end = shelfNumber(to);
    if (start === null || end === null || start > end) found.scaffali = t.erroreScaffali;
    const tooLong = [zone.trim(), ...params.corsie, ...params.livelli, ...params.posizioni].some(
      (part) => part.length > MAX_PART,
    );
    if (tooLong) found.input = t.erroreParte;
    else if (
      Object.keys(found).length === 0 &&
      zone.trim().length +
        longest(params.corsie) +
        SHELF_DIGITS +
        longest(params.livelli) +
        longest(params.posizioni) +
        CODE_JOINERS >
        MAX_CODE
    ) {
      found.input = t.erroreCodiceLungo;
    }
    if (Object.keys(found).length === 0 && tooMany) {
      found.input = t.troppe(total, MAX_LOCATIONS_PER_CALL);
    }
    return found;
  };

  const submit = () => {
    const found = validate();
    setProblems(found);
    const start = shelfNumber(from);
    const end = shelfNumber(to);
    if (Object.keys(found).length > 0 || site === null || start === null || end === null) return;
    void command.submit({
      id_sede: site,
      tipo: type,
      zona: zone.trim(),
      corsie: params.corsie,
      scaffali: { da: start, a: end },
      livelli: params.livelli,
      posizioni: params.posizioni,
    });
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);
  const hasInput = codes.length > 0;

  return (
    <ActionPanel
      title={t.generaTitolo}
      intro={`${t.generaTesto} ${t.schema}`}
      wide
      pending={command.pending}
      error={panelError(command, GENERATE_FIELDS) ?? msg('input') ?? null}
      onSubmit={submit}
      onClose={onClose}
      submitLabel={t.genera}
    >
      <SiteSelect value={site} onChange={setSite} sites={sites} error={msg('id_sede')} />
      <ChoiceSelect
        label={t.tipo}
        value={type}
        onChange={setType}
        options={LOCATION_TYPE_OPTIONS}
        error={msg('tipo')}
      />
      <TextField label={t.zona} value={zone} onChange={setZone} error={msg('zona')} mono />
      <TextField
        label={t.corsie}
        hint={t.elencoHint}
        value={aisles}
        onChange={setAisles}
        error={msg('corsie')}
        mono
      />
      <div className="field-row">
        <TextField
          label={t.scaffaliDa}
          value={from}
          onChange={setFrom}
          error={msg('scaffali')}
          mono
        />
        <TextField label={t.scaffaliA} value={to} onChange={setTo} hint={t.scaffaliHint} mono />
      </div>
      <TextField
        label={t.livelli}
        hint={t.elencoHint}
        value={levels}
        onChange={setLevels}
        error={msg('livelli')}
        mono
      />
      <TextField
        label={t.posizioni}
        hint={t.elencoHint}
        value={positions}
        onChange={setPositions}
        error={msg('posizioni')}
        mono
      />
      <section className="preview" aria-live="polite" aria-label={t.anteprima}>
        <h3 className="preview-title">{t.anteprima}</h3>
        {hasInput ? (
          <>
            <p className={tooMany ? 'field-error' : 'preview-total'}>
              {tooMany ? t.troppe(total, MAX_LOCATIONS_PER_CALL) : t.totale(total)}
            </p>
            <p className="field-hint">{t.primiCodici(codes.length)}</p>
            <ul className="code-list">
              {codes.map((code) => (
                <li key={code} className="mono">
                  {code}
                </li>
              ))}
              {total > codes.length ? (
                <li className="cell-sub">{t.altri(total - codes.length)}</li>
              ) : null}
            </ul>
          </>
        ) : (
          <p className="field-hint">{t.anteprimaVuota}</p>
        )}
      </section>
    </ActionPanel>
  );
}
