import { useState } from 'react';
import { type OrderOption, OrderPicker } from '../actions/OrderPicker.js';
import { ChoiceSelect } from '../actions/pickers.js';
import { ReleaseReservation } from '../actions/ReleaseReservation.js';
import { Reserve } from '../actions/Reserve.js';
import { Badge, type BadgeTone } from '../components/Badge.js';
import type { Column } from '../components/DataTable.js';
import { formatDateTime, formatQty } from '../format.js';
import { can } from '../permissions.js';
import { useSession } from '../session.js';
import type { RiservaRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';

const t = testi.riserve;
const PAGE_SIZE = 100;
type Panel = { kind: 'nuova' } | { kind: 'rilascia'; row: RiservaRow };

const TONE: Record<string, BadgeTone> = {
  attiva: 'riservato',
  rilasciata: 'neutro',
  consumata: 'disponibile',
};
const STATE_OPTIONS = Object.entries(t.stati).map(([value, label]) => ({ value, label }));

export function Riserve() {
  const { ruolo } = useSession();
  const [order, setOrder] = useState<OrderOption | null>(null);
  const [state, setState] = useState('attiva');
  const [panel, setPanel] = useState<Panel | null>(null);

  const list = usePagedList<RiservaRow>('/riserve', {
    id_ordine_cliente: order?.id_ordine,
    stato: state === '' ? undefined : state,
    limite: PAGE_SIZE,
  });
  const mayRelease = can(ruolo, 'ReleaseReservation');

  const columns: Column<RiservaRow>[] = [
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
    { key: 'qta', header: t.colQuantita, numeric: true, render: (r) => formatQty(r.quantita) },
    {
      key: 'ordine',
      header: t.colOrdine,
      render: (r) =>
        r.ordine_codice === null ? (
          <span className="cell-sub">{t.senzaOrdine}</span>
        ) : (
          <span className="mono">{r.ordine_codice}</span>
        ),
    },
    {
      key: 'stato',
      header: t.colStato,
      render: (r) => <Badge tone={TONE[r.stato] ?? 'neutro'}>{t.stati[r.stato] ?? r.stato}</Badge>,
    },
    {
      key: 'creata',
      header: t.colCreata,
      render: (r) => <span className="nowrap">{formatDateTime(r.creato_il)}</span>,
    },
    {
      key: 'chiusa',
      header: t.colChiusa,
      render: (r) =>
        r.chiuso_il === null ? '—' : <span className="nowrap">{formatDateTime(r.chiuso_il)}</span>,
    },
    ...(mayRelease
      ? [
          {
            key: 'azioni',
            header: testi.elenco.azioni,
            render: (r: RiservaRow) =>
              r.stato === 'attiva' ? (
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setPanel({ kind: 'rilascia', row: r })}
                  >
                    {testi.azioni.rilascia}
                  </button>
                </div>
              ) : null,
          },
        ]
      : []),
  ];

  const close = () => setPanel(null);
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
        {can(ruolo, 'Reserve') ? (
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setPanel({ kind: 'nuova' })}
            >
              {t.nuova}
            </button>
          </div>
        ) : null}
      </div>
      <div className="toolbar">
        <OrderPicker label={t.filtroOrdine} value={order} onChange={setOrder} popover />
        <ChoiceSelect
          label={t.filtroStato}
          value={state}
          onChange={setState}
          placeholder={t.tuttiStati}
          options={STATE_OPTIONS}
        />
      </div>
      <ListBody
        list={list}
        columns={columns}
        caption={t.titolo}
        rowKey={(r) => r.id_riserva}
        emptyTitle={t.vuoto}
        emptyText={t.vuotoTesto}
      />
      {panel?.kind === 'nuova' ? (
        <Reserve key="n" row={null} onClose={close} onDone={done} />
      ) : null}
      {panel?.kind === 'rilascia' ? (
        <ReleaseReservation
          key={panel.row.id_riserva}
          row={panel.row}
          onClose={close}
          onDone={done}
        />
      ) : null}
    </>
  );
}
