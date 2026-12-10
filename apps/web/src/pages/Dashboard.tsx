import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.js';
import { Badge, type BadgeTone } from '../components/Badge.js';
import { type Column, DataTable } from '../components/DataTable.js';
import { EmptyState } from '../components/EmptyState.js';
import { Spinner } from '../components/Spinner.js';
import { StatCard } from '../components/StatCard.js';
import { formatDateTime, formatQty } from '../format.js';
import { testi } from '../testi.js';

type Movimento = {
  id_movimento: number;
  tipo: string;
  id_articolo: number;
  quantita: number;
  id_ubicazione_da: number | null;
  id_ubicazione_a: number | null;
  registrato_il: string;
};
type RiservaScoperta = {
  id_articolo: number;
  codice: string;
  descrizione: string;
  id_sede: number;
  libera: number;
};
type Cruscotto = {
  articoli_a_stock: number;
  pezzi_disponibili: number;
  pezzi_riservati: number;
  pezzi_bloccati: number;
  pezzi_in_controllo: number;
  anomalie_aperte: number;
  avvisi_crm_in_coda: number;
  avvisi_crm_in_errore: number;
  crm_collegato: boolean;
  ultimi_movimenti: Movimento[];
  riserve_scoperte: RiservaScoperta[];
  riserve_scoperte_totale: number;
};

const t = testi.cruscotto;
const MOVEMENT_TONE: Readonly<Record<string, BadgeTone>> = {
  INBOUND: 'entrata',
  ADJUSTMENT_IN: 'entrata',
  OUTBOUND: 'uscita',
  ADJUSTMENT_OUT: 'uscita',
};
const place = (id: number | null) => (id === null ? '—' : `#${id}`);

const MOVEMENT_COLUMNS: readonly Column<Movimento>[] = [
  {
    key: 'data',
    header: t.colData,
    render: (m) => <span className="nowrap">{formatDateTime(m.registrato_il)}</span>,
  },
  {
    key: 'tipo',
    header: t.colTipo,
    render: (m) => (
      <Badge tone={MOVEMENT_TONE[m.tipo] ?? 'neutro'}>
        {testi.movimentiTipi[m.tipo] ?? m.tipo}
      </Badge>
    ),
  },
  { key: 'art', header: t.colArticolo, render: (m) => `#${m.id_articolo}` },
  { key: 'qta', header: t.colQuantita, numeric: true, render: (m) => formatQty(m.quantita) },
  {
    key: 'percorso',
    header: t.colPercorso,
    render: (m) => `${place(m.id_ubicazione_da)} → ${place(m.id_ubicazione_a)}`,
  },
];

const UNCOVERED_COLUMNS: readonly Column<RiservaScoperta>[] = [
  {
    key: 'art',
    header: t.colArticolo,
    render: (r) => (
      <>
        <div className="cell-strong mono">{r.codice}</div>
        <div className="cell-sub">{r.descrizione}</div>
      </>
    ),
  },
  { key: 'sede', header: t.colSede, render: (r) => `#${r.id_sede}` },
  {
    key: 'libera',
    header: t.colLibera,
    numeric: true,
    render: (r) => <span className={r.libera < 0 ? 'neg' : undefined}>{formatQty(r.libera)}</span>,
  },
];

export function Dashboard() {
  const [dati, setDati] = useState<Cruscotto | null>(null);
  const [errore, setErrore] = useState<string | null>(null);

  const carica = useCallback(() => {
    setErrore(null);
    api
      .get<Cruscotto>('/cruscotto')
      .then(setDati)
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) return; // handled by the session
        setErrore(err instanceof ApiError ? err.messaggio : t.errore);
      });
  }, []);

  useEffect(carica, [carica]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t.titolo}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
      </div>
      {errore !== null ? (
        <div className="alert" role="alert">
          <span>{errore}</span>
          <button type="button" className="btn" onClick={carica}>
            {t.riprova}
          </button>
        </div>
      ) : dati === null ? (
        <Spinner />
      ) : (
        <DashboardBody dati={dati} />
      )}
    </>
  );
}

function DashboardBody({ dati }: { dati: Cruscotto }) {
  const scoperte = dati.riserve_scoperte;
  return (
    <>
      <div className="stat-grid">
        <StatCard
          label={t.articoli}
          value={formatQty(dati.articoli_a_stock)}
          icon="boxes"
          href="#/giacenze"
        />
        <StatCard
          label={t.disponibili}
          value={formatQty(dati.pezzi_disponibili)}
          hint={t.inControllo(formatQty(dati.pezzi_in_controllo))}
          icon="check"
          tone="disponibile"
          href="#/disponibilita"
        />
        <StatCard
          label={t.riservati}
          value={formatQty(dati.pezzi_riservati)}
          icon="bookmark"
          tone="riservato"
          href="#/riserve"
        />
        <StatCard
          label={t.bloccati}
          value={formatQty(dati.pezzi_bloccati)}
          icon="lock"
          tone="bloccato"
          href="#/giacenze"
        />
        <StatCard
          label={t.anomalie}
          value={formatQty(dati.anomalie_aperte)}
          icon="alert"
          tone="controllo"
          href="#/anomalie"
        />
        {dati.crm_collegato ? (
          <StatCard
            label={t.avvisiCrm}
            value={formatQty(dati.avvisi_crm_in_coda)}
            hint={t.inErrore(formatQty(dati.avvisi_crm_in_errore))}
            icon="bell"
            href="#/sistema"
          />
        ) : (
          <StatCard
            label={t.avvisiCrm}
            value={t.crmNonCollegato}
            hint={t.crmNonCollegatoTesto}
            icon="bell"
            tone="neutro"
            muted
            href="#/sistema"
          />
        )}
      </div>
      <div className="dash-grid">
        <section className="card" aria-labelledby="t-mov">
          <div className="card-head">
            <h2 id="t-mov" className="card-title">
              {t.ultimiMovimenti}
            </h2>
            <a className="card-link" href="#/movimenti">
              {t.vediTutti}
            </a>
          </div>
          {dati.ultimi_movimenti.length === 0 ? (
            <EmptyState title={t.nessunMovimento} text={t.nessunMovimentoTesto} icon="swap" />
          ) : (
            <DataTable
              caption={t.ultimiMovimenti}
              columns={MOVEMENT_COLUMNS}
              rows={dati.ultimi_movimenti}
              rowKey={(m) => m.id_movimento}
            />
          )}
        </section>
        <section className="card" aria-labelledby="t-risc">
          <div className="card-head">
            <h2 id="t-risc" className="card-title">
              {t.riserveScoperte}
              <span className="card-count tnum">{formatQty(dati.riserve_scoperte_totale)}</span>
            </h2>
            <a className="card-link" href="#/disponibilita">
              {testi.nav.disponibilita}
            </a>
          </div>
          {scoperte.length === 0 ? (
            <EmptyState title={t.nessunaScoperta} text={t.nessunaScopertaTesto} icon="check" />
          ) : (
            <>
              <DataTable
                caption={t.riserveScoperte}
                columns={UNCOVERED_COLUMNS}
                rows={scoperte}
                rowKey={(r) => `${r.id_articolo}.${r.id_sede}`}
                rowClass={(r) => (r.libera < 0 ? 'row-alert' : undefined)}
              />
              {dati.riserve_scoperte_totale > scoperte.length ? (
                <p className="cell-sub" style={{ padding: 'var(--s1) var(--s2)' }}>
                  {t.riserveScopertePiu(scoperte.length, dati.riserve_scoperte_totale)}
                </p>
              ) : null}
            </>
          )}
        </section>
      </div>
    </>
  );
}
