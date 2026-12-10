import { useState } from 'react';
import { AdjustAuthorized } from '../actions/AdjustAuthorized.js';
import { BlockStock } from '../actions/BlockStock.js';
import { MoveStock } from '../actions/MoveStock.js';
import { ChoiceSelect, useSites } from '../actions/pickers.js';
import { ReleaseStock } from '../actions/ReleaseStock.js';
import { Badge } from '../components/Badge.js';
import type { Column } from '../components/DataTable.js';
import { formatDateTime, formatQty } from '../format.js';
import { can } from '../permissions.js';
import { useSession } from '../session.js';
import { type GiacenzaRow, STATE_TONE } from '../stockTypes.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';
import { useDebounced } from './useDebounced.js';

const t = testi.giacenze;
const PAGE_SIZE = 100;
const MAX_SEARCH = 100;
type ActionKind = 'sposta' | 'blocca' | 'rilascia' | 'rettifica';

const STATE_OPTIONS = Object.entries(testi.stati).map(([value, label]) => ({ value, label }));

export function Giacenze() {
  const { ruolo } = useSession();
  const [search, setSearch] = useState('');
  const [site, setSite] = useState('');
  const [state, setState] = useState('');
  const [action, setAction] = useState<{ kind: ActionKind; row: GiacenzaRow } | null>(null);
  const sites = useSites();
  const cerca = useDebounced(search.trim());

  const list = usePagedList<GiacenzaRow>('/giacenze', {
    cerca: cerca === '' ? undefined : cerca,
    id_sede: site === '' ? undefined : site,
    stato: state === '' ? undefined : state,
    limite: PAGE_SIZE,
  });

  const permitted = (row: GiacenzaRow): Array<{ kind: ActionKind; label: string }> => [
    ...(can(ruolo, 'MoveStock') ? [{ kind: 'sposta' as const, label: testi.azioni.sposta }] : []),
    ...(can(ruolo, 'BlockStock') && row.stato_stock !== 'bloccato'
      ? [{ kind: 'blocca' as const, label: testi.azioni.blocca }]
      : []),
    ...(can(ruolo, 'ReleaseStock') && row.stato_stock !== 'disponibile'
      ? [{ kind: 'rilascia' as const, label: testi.azioni.rilascia }]
      : []),
    ...(can(ruolo, 'AdjustAuthorized')
      ? [{ kind: 'rettifica' as const, label: testi.azioni.rettifica }]
      : []),
  ];

  const columns: Column<GiacenzaRow>[] = [
    {
      key: 'art',
      header: t.colArticolo,
      render: (r) => (
        <>
          <div className="cell-strong mono">{r.articolo_codice}</div>
          <div className="cell-sub">{r.articolo_descrizione}</div>
        </>
      ),
    },
    {
      key: 'ubi',
      header: t.colUbicazione,
      render: (r) => <span className="mono">{r.codice_ubicazione}</span>,
    },
    { key: 'sede', header: t.colSede, render: (r) => r.sede_nome },
    {
      key: 'stato',
      header: t.colStato,
      render: (r) => (
        <Badge tone={STATE_TONE[r.stato_stock]}>
          {testi.stati[r.stato_stock] ?? r.stato_stock}
        </Badge>
      ),
    },
    { key: 'qta', header: t.colQuantita, numeric: true, render: (r) => formatQty(r.quantita) },
    {
      key: 'agg',
      header: t.colAggiornato,
      render: (r) => <span className="nowrap">{formatDateTime(r.aggiornato_il)}</span>,
    },
    ...(can(ruolo, 'MoveStock') || can(ruolo, 'BlockStock') || can(ruolo, 'AdjustAuthorized')
      ? [
          {
            key: 'azioni',
            header: testi.elenco.azioni,
            render: (r: GiacenzaRow) => (
              <div className="row-actions">
                {permitted(r).map((a) => (
                  <button
                    key={a.kind}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setAction({ kind: a.kind, row: r })}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            ),
          },
        ]
      : []),
  ];

  const close = () => setAction(null);
  const done = () => {
    setAction(null);
    list.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t.titolo}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="field toolbar-grow">
          <label className="field-label" htmlFor="giacenze-cerca">
            {testi.elenco.cerca}
          </label>
          <input
            id="giacenze-cerca"
            className="input"
            type="search"
            autoComplete="off"
            maxLength={MAX_SEARCH}
            placeholder={t.cercaPlaceholder}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <ChoiceSelect
          label={t.filtroSede}
          value={site}
          onChange={setSite}
          placeholder={testi.elenco.tutte}
          options={(sites.data ?? []).map((s) => ({ value: String(s.id_sede), label: s.nome }))}
        />
        <ChoiceSelect
          label={t.filtroStato}
          value={state}
          onChange={setState}
          placeholder={testi.elenco.tutti}
          options={STATE_OPTIONS}
        />
      </div>
      <ListBody
        list={list}
        columns={columns}
        caption={t.titolo}
        rowKey={(r) => `${r.id_articolo}.${r.id_ubicazione}.${r.stato_stock}`}
        emptyTitle={t.vuoto}
        emptyText={t.vuotoTesto}
      />
      {action?.kind === 'sposta' ? (
        <MoveStock key="m" row={action.row} onClose={close} onDone={done} />
      ) : null}
      {action?.kind === 'blocca' ? (
        <BlockStock key="b" row={action.row} onClose={close} onDone={done} />
      ) : null}
      {action?.kind === 'rilascia' ? (
        <ReleaseStock key="r" row={action.row} onClose={close} onDone={done} />
      ) : null}
      {action?.kind === 'rettifica' ? (
        <AdjustAuthorized key="a" row={action.row} onClose={close} onDone={done} />
      ) : null}
    </>
  );
}
