import { Recap } from '../actions/ActionPanel.js';
import { api } from '../api.js';
import { Badge } from '../components/Badge.js';
import { type Column, DataTable } from '../components/DataTable.js';
import { EmptyState } from '../components/EmptyState.js';
import { SidePanel } from '../components/SidePanel.js';
import { Spinner } from '../components/Spinner.js';
import { formatDate, formatQty } from '../format.js';
import { testi } from '../testi.js';
import { useLoader } from '../useLoader.js';

const t = testi.anagrafiche;

export type OrderRow = {
  id_ordine: number;
  codice: string;
  cliente: string;
  stato: string;
  data_ordine: string;
  data_promessa: string | null;
};
type OrderLine = {
  id_riga_ordine: number;
  tipo_riga: string;
  descrizione: string;
  quantita: number;
  codice_articolo: string | null;
};
type OrderDetailData = OrderRow & { righe: OrderLine[] };

const lineColumns: Column<OrderLine>[] = [
  {
    key: 'art',
    header: t.colRigaArticolo,
    render: (r) => (
      <>
        {r.codice_articolo === null ? null : (
          <div className="cell-strong mono">{r.codice_articolo}</div>
        )}
        <div className="cell-sub">{r.descrizione}</div>
      </>
    ),
  },
  { key: 'tipo', header: t.colRigaTipo, render: (r) => t.tipiRiga[r.tipo_riga] ?? r.tipo_riga },
  { key: 'qta', header: t.colRigaQuantita, numeric: true, render: (r) => formatQty(r.quantita) },
];

/** Read-only side panel with an order and its lines. */
export function OrderDetail({ order, onClose }: { order: OrderRow; onClose: () => void }) {
  const detail = useLoader(
    () => api.get<OrderDetailData>(`/anagrafiche/ordini/${order.id_ordine}`),
    String(order.id_ordine),
  );
  const data = detail.data;
  return (
    <SidePanel
      open
      title={t.ordineTitolo(order.codice)}
      onClose={onClose}
      footer={
        <button type="button" className="btn" onClick={onClose}>
          {testi.comuni.chiudi}
        </button>
      }
    >
      <Recap
        items={[
          [t.ordineCliente, order.cliente],
          [t.ordineStato, <Badge key="s">{t.statiOrdine[order.stato] ?? order.stato}</Badge>],
          [t.ordineData, formatDate(order.data_ordine)],
          [t.ordinePromessa, order.data_promessa === null ? '—' : formatDate(order.data_promessa)],
        ]}
      />
      <h3 className="preview-title">{t.righe}</h3>
      {detail.loading && data === null ? <Spinner /> : null}
      {detail.error !== null ? (
        <div className="alert" role="alert">
          <span>{detail.error}</span>
          <button type="button" className="btn" onClick={detail.reload}>
            {testi.elenco.riprova}
          </button>
        </div>
      ) : null}
      {data === null ? null : data.righe.length === 0 ? (
        <EmptyState icon="inbox" title={t.nessunaRiga} />
      ) : (
        <DataTable
          caption={t.righe}
          columns={lineColumns}
          rows={data.righe}
          rowKey={(r) => r.id_riga_ordine}
        />
      )}
    </SidePanel>
  );
}
