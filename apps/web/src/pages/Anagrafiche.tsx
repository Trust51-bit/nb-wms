import { type ReactNode, useState } from 'react';
import { ChoiceSelect } from '../actions/pickers.js';
import { Badge } from '../components/Badge.js';
import type { Column } from '../components/DataTable.js';
import { formatDate } from '../format.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';
import { OrderDetail, type OrderRow } from './OrderDetail.js';
import { useDebounced } from './useDebounced.js';

const t = testi.anagrafiche;
const PAGE_SIZE = 100;
const MAX_SEARCH = 100;

export const MASTER_DATA_TYPES = ['articoli', 'sedi', 'clienti', 'fornitori', 'ordini'] as const;
export type MasterDataType = (typeof MASTER_DATA_TYPES)[number];

export const isMasterDataType = (value: string): value is MasterDataType =>
  (MASTER_DATA_TYPES as readonly string[]).includes(value);

type Article = {
  id_articolo: number;
  codice: string;
  descrizione: string;
  categoria: string | null;
  serializzato: number;
  attivo: number;
};
type Site = { id_sede: number; nome: string; tipo: string; indirizzo: string | null };
type Customer = {
  id_cliente: number;
  ragione_sociale: string | null;
  nome: string | null;
  cognome: string | null;
  telefono: string | null;
  email: string | null;
  citta: string | null;
  partita_iva: string | null;
  stato: string;
};
type Supplier = {
  id_fornitore: number;
  ragione_sociale: string;
  referente: string | null;
  telefono: string | null;
  email: string | null;
  partita_iva: string | null;
  attivo: number;
};

const dash = (value: string | null | undefined): ReactNode =>
  value === null || value === undefined || value === '' ? (
    <span className="cell-sub">—</span>
  ) : (
    value
  );
const yesNo = (flag: number) => (flag === 1 ? t.si : t.no);

const articleColumns: Column<Article>[] = [
  {
    key: 'codice',
    header: t.colCodice,
    render: (r) => <span className="cell-strong mono">{r.codice}</span>,
  },
  { key: 'descr', header: t.colDescrizione, render: (r) => r.descrizione },
  { key: 'cat', header: t.colCategoria, render: (r) => dash(r.categoria) },
  {
    key: 'seriale',
    header: t.colSerializzato,
    render: (r) => (r.serializzato === 1 ? t.serializzato : t.aQuantita),
  },
  {
    key: 'attivo',
    header: t.colAttivo,
    render: (r) => (
      <Badge tone={r.attivo === 1 ? 'disponibile' : 'neutro'}>{yesNo(r.attivo)}</Badge>
    ),
  },
];
const siteColumns: Column<Site>[] = [
  { key: 'nome', header: t.colNome, render: (r) => <span className="cell-strong">{r.nome}</span> },
  { key: 'tipo', header: t.colTipo, render: (r) => r.tipo },
  { key: 'ind', header: t.colIndirizzo, render: (r) => dash(r.indirizzo) },
];
const customerName = (c: Customer) =>
  c.ragione_sociale ?? ([c.nome, c.cognome].filter(Boolean).join(' ') || '—');
const customerColumns: Column<Customer>[] = [
  {
    key: 'nome',
    header: t.colNome,
    render: (r) => <span className="cell-strong">{customerName(r)}</span>,
  },
  { key: 'citta', header: t.colCitta, render: (r) => dash(r.citta) },
  {
    key: 'iva',
    header: t.colPartitaIva,
    render: (r) => <span className="mono">{dash(r.partita_iva)}</span>,
  },
  { key: 'tel', header: t.colTelefono, render: (r) => dash(r.telefono) },
  { key: 'email', header: t.colEmail, render: (r) => dash(r.email) },
  { key: 'stato', header: t.colStato, render: (r) => r.stato },
];
const supplierColumns: Column<Supplier>[] = [
  {
    key: 'nome',
    header: t.colNome,
    render: (r) => <span className="cell-strong">{r.ragione_sociale}</span>,
  },
  { key: 'ref', header: t.colReferente, render: (r) => dash(r.referente) },
  {
    key: 'iva',
    header: t.colPartitaIva,
    render: (r) => <span className="mono">{dash(r.partita_iva)}</span>,
  },
  { key: 'tel', header: t.colTelefono, render: (r) => dash(r.telefono) },
  { key: 'email', header: t.colEmail, render: (r) => dash(r.email) },
  {
    key: 'attivo',
    header: t.colAttivo,
    render: (r) => (
      <Badge tone={r.attivo === 1 ? 'disponibile' : 'neutro'}>{yesNo(r.attivo)}</Badge>
    ),
  },
];

function Tabs({ active }: { active: MasterDataType }) {
  return (
    <nav className="tabs" aria-label={t.tabs}>
      {MASTER_DATA_TYPES.map((type) => (
        <a
          key={type}
          href={`#/anagrafiche/${type}`}
          className="tab"
          {...(type === active ? { 'aria-current': 'page' as const } : {})}
        >
          {testi.nav[type]}
        </a>
      ))}
    </nav>
  );
}

const ORDER_STATE_OPTIONS = Object.entries(t.statiOrdine).map(([value, label]) => ({
  value,
  label,
}));

export function Anagrafiche({ type }: { type: MasterDataType }) {
  const [search, setSearch] = useState('');
  const [orderState, setOrderState] = useState('');
  const [opened, setOpened] = useState<OrderRow | null>(null);
  const cerca = useDebounced(search.trim());
  const searchable = type !== 'sedi';

  const list = usePagedList<Record<string, unknown>>(`/anagrafiche/${type}`, {
    cerca: searchable && cerca !== '' ? cerca : undefined,
    stato: type === 'ordini' && orderState !== '' ? orderState : undefined,
    limite: PAGE_SIZE,
  });

  const orderColumns: Column<OrderRow>[] = [
    {
      key: 'codice',
      header: t.colCodice,
      render: (r) => <span className="cell-strong mono">{r.codice}</span>,
    },
    { key: 'cliente', header: t.colCliente, render: (r) => r.cliente },
    {
      key: 'stato',
      header: t.colStato,
      render: (r) => <Badge>{t.statiOrdine[r.stato] ?? r.stato}</Badge>,
    },
    {
      key: 'data',
      header: t.colDataOrdine,
      render: (r) => <span className="nowrap">{formatDate(r.data_ordine)}</span>,
    },
    {
      key: 'promessa',
      header: t.colDataPromessa,
      render: (r) =>
        r.data_promessa === null ? (
          '—'
        ) : (
          <span className="nowrap">{formatDate(r.data_promessa)}</span>
        ),
    },
    {
      key: 'azioni',
      header: t.colAzioni,
      render: (r) => (
        <div className="row-actions">
          <button type="button" className="btn btn-sm" onClick={() => setOpened(r)}>
            {t.apri}
          </button>
        </div>
      ),
    },
  ];

  const table = {
    articoli: { columns: articleColumns, key: (r: Article) => r.id_articolo },
    sedi: { columns: siteColumns, key: (r: Site) => r.id_sede },
    clienti: { columns: customerColumns, key: (r: Customer) => r.id_cliente },
    fornitori: { columns: supplierColumns, key: (r: Supplier) => r.id_fornitore },
    ordini: { columns: orderColumns, key: (r: OrderRow) => r.id_ordine },
  }[type] as {
    columns: Column<Record<string, unknown>>[];
    key: (r: Record<string, unknown>) => number;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{testi.nav[type]}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
      </div>
      <Tabs active={type} />
      {searchable ? (
        <div className="toolbar">
          <div className="field toolbar-grow">
            <label className="field-label" htmlFor="anag-cerca">
              {t.cerca}
            </label>
            <input
              id="anag-cerca"
              className="input"
              type="search"
              autoComplete="off"
              maxLength={MAX_SEARCH}
              placeholder={t.cercaPlaceholder[type]}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {type === 'ordini' ? (
            <ChoiceSelect
              label={t.filtroStato}
              value={orderState}
              onChange={setOrderState}
              placeholder={testi.elenco.tutti}
              options={ORDER_STATE_OPTIONS}
            />
          ) : null}
        </div>
      ) : null}
      <ListBody
        list={list}
        columns={table.columns}
        caption={testi.nav[type]}
        rowKey={table.key}
        emptyTitle={t.vuoto}
        emptyText={t.vuotoTesto}
      />
      {opened === null ? null : <OrderDetail order={opened} onClose={() => setOpened(null)} />}
    </>
  );
}
