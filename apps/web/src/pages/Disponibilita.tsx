import { useState } from 'react';
import { ChoiceSelect, useSites } from '../actions/pickers.js';
import { Reserve } from '../actions/Reserve.js';
import type { Column } from '../components/DataTable.js';
import { formatQty } from '../format.js';
import { can } from '../permissions.js';
import { useSession } from '../session.js';
import type { DisponibilitaRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';
import { useDebounced } from './useDebounced.js';

const t = testi.disponibilita;
const PAGE_SIZE = 100;
const MAX_SEARCH = 100;

export function Disponibilita() {
  const { ruolo } = useSession();
  const [search, setSearch] = useState('');
  const [site, setSite] = useState('');
  // `null` = closed, `'nuova'` = free reservation, a row = reservation prefilled from the row.
  const [panel, setPanel] = useState<DisponibilitaRow | 'nuova' | null>(null);
  const sites = useSites();
  const cerca = useDebounced(search.trim());
  const mayReserve = can(ruolo, 'Reserve');

  const list = usePagedList<DisponibilitaRow>('/disponibilita', {
    cerca: cerca === '' ? undefined : cerca,
    id_sede: site === '' ? undefined : site,
    limite: PAGE_SIZE,
  });

  const columns: Column<DisponibilitaRow>[] = [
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
    { key: 'sede', header: t.colSede, render: (r) => r.sede_nome },
    { key: 'fisica', header: t.colFisica, numeric: true, render: (r) => formatQty(r.fisica) },
    { key: 'ctl', header: t.colControllo, numeric: true, render: (r) => formatQty(r.in_controllo) },
    { key: 'blk', header: t.colBloccata, numeric: true, render: (r) => formatQty(r.bloccata) },
    {
      key: 'disp',
      header: t.colDisponibile,
      numeric: true,
      render: (r) => formatQty(r.disponibile),
    },
    { key: 'ris', header: t.colRiservata, numeric: true, render: (r) => formatQty(r.riservata) },
    {
      key: 'libera',
      header: t.colLibera,
      numeric: true,
      render: (r) =>
        r.libera < 0 ? (
          <span className="neg" title={t.riservaScoperta}>
            {formatQty(r.libera)}
            <span className="sr-only"> ({t.riservaScoperta})</span>
          </span>
        ) : (
          formatQty(r.libera)
        ),
    },
    ...(mayReserve
      ? [
          {
            key: 'azioni',
            header: testi.elenco.azioni,
            render: (r: DisponibilitaRow) => (
              <div className="row-actions">
                <button type="button" className="btn btn-sm" onClick={() => setPanel(r)}>
                  {testi.azioni.riserva}
                </button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const done = () => {
    setPanel(null);
    list.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t.titolo}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
        {mayReserve ? (
          <button type="button" className="btn btn-primary" onClick={() => setPanel('nuova')}>
            {t.nuovaRiserva}
          </button>
        ) : null}
      </div>
      <div className="toolbar">
        <div className="field toolbar-grow">
          <label className="field-label" htmlFor="disp-cerca">
            {testi.elenco.cerca}
          </label>
          <input
            id="disp-cerca"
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
          label={testi.giacenze.filtroSede}
          value={site}
          onChange={setSite}
          placeholder={testi.elenco.tutte}
          options={(sites.data ?? []).map((s) => ({ value: String(s.id_sede), label: s.nome }))}
        />
      </div>
      <ListBody
        list={list}
        columns={columns}
        caption={t.titolo}
        rowKey={(r) => `${r.id_articolo}.${r.id_sede}`}
        rowClass={(r) => (r.libera < 0 ? 'row-alert' : undefined)}
        emptyTitle={t.vuoto}
        emptyText={t.vuotoTesto}
      />
      {panel === null ? null : (
        <Reserve
          row={panel === 'nuova' ? null : panel}
          onClose={() => setPanel(null)}
          onDone={done}
        />
      )}
    </>
  );
}
