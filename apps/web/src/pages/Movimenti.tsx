import { useMemo, useState } from 'react';
import {
  type ArticleOption,
  ArticlePicker,
  ChoiceSelect,
  LocationSelect,
  useLocations,
} from '../actions/pickers.js';
import { ReverseMovement } from '../actions/ReverseMovement.js';
import { Badge } from '../components/Badge.js';
import type { Column } from '../components/DataTable.js';
import { formatDateTime, formatQty, localDayEndIso, localDayStartIso } from '../format.js';
import { can } from '../permissions.js';
import { useSession } from '../session.js';
import { type MovimentoRow, movementTone } from '../stockTypes.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';

const t = testi.movimenti;
const PAGE_SIZE = 50;
const CAUSALI = Object.entries(testi.movimentiTipi).map(([value, label]) => ({ value, label }));

export function Movimenti() {
  const { ruolo } = useSession();
  const [article, setArticle] = useState<ArticleOption | null>(null);
  const [location, setLocation] = useState<number | null>(null);
  const [causale, setCausale] = useState('');
  const [dal, setDal] = useState('');
  const [al, setAl] = useState('');
  const [reversing, setReversing] = useState<MovimentoRow | null>(null);
  const locations = useLocations();

  // The period is local days: from 00:00 of `dal` to 23:59:59.999 of `al`, local time.
  const periodInverted = dal !== '' && al !== '' && dal > al;
  const query = useMemo(
    () => ({
      id_articolo: article?.id_articolo,
      id_ubicazione: location ?? undefined,
      causale: causale === '' ? undefined : causale,
      dal: dal === '' || periodInverted ? undefined : (localDayStartIso(dal) ?? undefined),
      al: al === '' || periodInverted ? undefined : (localDayEndIso(al) ?? undefined),
      ordine: 'desc',
      limite: PAGE_SIZE,
    }),
    [article, location, causale, dal, al, periodInverted],
  );
  const list = usePagedList<MovimentoRow>('/movimenti', query);
  const mayReverse = can(ruolo, 'ReverseMovement');
  const filtered =
    article !== null || location !== null || causale !== '' || dal !== '' || al !== '';

  const columns: Column<MovimentoRow>[] = [
    { key: 'id', header: t.colId, numeric: true, render: (m) => m.id_movimento },
    {
      key: 'data',
      header: t.colData,
      render: (m) => <span className="nowrap">{formatDateTime(m.registrato_il)}</span>,
    },
    {
      key: 'tipo',
      header: t.colTipo,
      render: (m) => (
        <Badge tone={movementTone(m.tipo)}>{testi.movimentiTipi[m.tipo] ?? m.tipo}</Badge>
      ),
    },
    {
      key: 'art',
      header: t.colArticolo,
      render: (m) => (
        <>
          <div className="cell-strong mono">{m.articolo_codice}</div>
          <div className="cell-sub">{m.articolo_descrizione}</div>
        </>
      ),
    },
    { key: 'qta', header: t.colQuantita, numeric: true, render: (m) => formatQty(m.quantita) },
    {
      key: 'percorso',
      header: t.colPercorso,
      render: (m) => (
        <span className="mono nowrap">
          {m.ubicazione_da_codice ?? '—'} → {m.ubicazione_a_codice ?? '—'}
        </span>
      ),
    },
    { key: 'sede-mov', header: t.colSede, render: (m) => m.sede_nome },
    {
      key: 'storno',
      header: t.colStorno,
      render: (m) =>
        m.id_movimento_stornato !== null ? (
          <span className="cell-sub">{t.stornoDi(m.id_movimento_stornato)}</span>
        ) : m.stornato_da !== null ? (
          <span className="cell-sub">{t.stornato}</span>
        ) : null,
    },
    ...(mayReverse
      ? [
          {
            key: 'azioni',
            header: testi.elenco.azioni,
            render: (m: MovimentoRow) =>
              m.id_movimento_stornato === null && m.stornato_da === null ? (
                <div className="row-actions">
                  <button type="button" className="btn btn-sm" onClick={() => setReversing(m)}>
                    {testi.azioni.storna}
                  </button>
                </div>
              ) : null,
          },
        ]
      : []),
  ];

  const reset = () => {
    setArticle(null);
    setLocation(null);
    setCausale('');
    setDal('');
    setAl('');
  };
  const done = () => {
    setReversing(null);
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
      <div className="toolbar toolbar-wrap">
        <div className="toolbar-article">
          <ArticlePicker label={t.filtroArticolo} value={article} onChange={setArticle} />
        </div>
        <LocationSelect
          label={t.filtroUbicazione}
          value={location}
          onChange={setLocation}
          locations={locations}
          searchable={false}
        />
        <ChoiceSelect
          label={t.filtroCausale}
          value={causale}
          onChange={setCausale}
          placeholder={testi.elenco.tutte}
          options={CAUSALI}
        />
        <div className="field">
          <label className="field-label" htmlFor="mov-dal">
            {t.filtroDal}
          </label>
          <input
            id="mov-dal"
            className="input"
            type="date"
            value={dal}
            max={al === '' ? undefined : al}
            onChange={(event) => setDal(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="mov-al">
            {t.filtroAl}
          </label>
          <input
            id="mov-al"
            className="input"
            type="date"
            value={al}
            min={dal === '' ? undefined : dal}
            onChange={(event) => setAl(event.target.value)}
          />
        </div>
        {filtered ? (
          <button type="button" className="btn btn-ghost toolbar-reset" onClick={reset}>
            {t.pulisci}
          </button>
        ) : null}
      </div>
      {periodInverted ? (
        <div className="alert" role="alert">
          {t.periodoInvertito}
        </div>
      ) : null}
      {periodInverted ? null : (
        <ListBody
          list={list}
          columns={columns}
          caption={t.titolo}
          rowKey={(m) => m.id_movimento}
          emptyTitle={t.vuoto}
          emptyText={t.vuotoTesto}
        />
      )}
      {reversing === null ? null : (
        <ReverseMovement row={reversing} onClose={() => setReversing(null)} onDone={done} />
      )}
    </>
  );
}
