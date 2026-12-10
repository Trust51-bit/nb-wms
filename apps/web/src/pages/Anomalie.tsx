import { useState } from 'react';
import { ChoiceSelect } from '../actions/pickers.js';
import { Badge, type BadgeTone } from '../components/Badge.js';
import type { Column } from '../components/DataTable.js';
import { formatDateTime } from '../format.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';

const t = testi.anomalie;
const PAGE_SIZE = 100;

type AnomaliaRow = {
  id_anomalia: number;
  tipo: string;
  tipo_descrizione: string | null;
  stato: string;
  descrizione: string;
  sede_nome: string | null;
  codice_letto: string | null;
  creata_il: string;
};

const TONE: Record<string, BadgeTone> = {
  aperta: 'bloccato',
  in_verifica: 'controllo',
  risolta: 'disponibile',
};
const STATE_OPTIONS = [
  { value: 'aperta', label: t.soloAperte },
  { value: 'chiusa', label: t.soloChiuse },
];

const columns: Column<AnomaliaRow>[] = [
  {
    key: 'tipo',
    header: t.colTipo,
    render: (a) => <span className="cell-strong">{a.tipo_descrizione ?? a.tipo}</span>,
  },
  {
    key: 'stato',
    header: t.colStato,
    render: (a) => <Badge tone={TONE[a.stato] ?? 'neutro'}>{t.stati[a.stato] ?? a.stato}</Badge>,
  },
  {
    key: 'descr',
    header: t.colDescrizione,
    render: (a) => <span className="wrap">{a.descrizione}</span>,
  },
  { key: 'sede', header: t.colSede, render: (a) => a.sede_nome ?? '—' },
  {
    key: 'codice',
    header: t.colCodiceLetto,
    render: (a) => (a.codice_letto === null ? '—' : <span className="mono">{a.codice_letto}</span>),
  },
  {
    key: 'data',
    header: t.colData,
    render: (a) => <span className="nowrap">{formatDateTime(a.creata_il)}</span>,
  },
];

export function Anomalie() {
  const [state, setState] = useState('');
  const list = usePagedList<AnomaliaRow>('/anomalie', {
    stato: state === '' ? undefined : state,
    limite: PAGE_SIZE,
  });
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t.titolo}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
      </div>
      <div className="toolbar">
        <ChoiceSelect
          label={t.filtroStato}
          value={state}
          onChange={setState}
          placeholder={testi.elenco.tutte}
          options={STATE_OPTIONS}
        />
      </div>
      <ListBody
        list={list}
        columns={columns}
        caption={t.titolo}
        rowKey={(a) => a.id_anomalia}
        emptyTitle={t.vuoto}
        emptyText={t.vuotoTesto}
      />
    </>
  );
}
