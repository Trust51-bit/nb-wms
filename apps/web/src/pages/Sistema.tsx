import { roleHoldsScope } from '@nbwms/shared';
import type { ReactNode } from 'react';
import { api } from '../api.js';
import { Spinner } from '../components/Spinner.js';
import { formatDateTime, formatQty } from '../format.js';
import { useSession } from '../session.js';
import { testi } from '../testi.js';
import { useLoader } from '../useLoader.js';
import { Tokens } from './Tokens.js';

const t = testi.sistema;

type Sistema = {
  versione: string;
  avvio_il: string;
  outbox: { in_coda: number; in_errore: number; ultimo_errore: string | null };
  database: { percorso: string } | null;
};

async function loadSystem(): Promise<{ sistema: Sistema; crmCollegato: boolean | null }> {
  const [sistema, cruscotto] = await Promise.all([
    api.get<Sistema>('/sistema'),
    // The CRM link flag is a nicety: if the dashboard read fails the rest still shows.
    api.get<{ crm_collegato?: boolean }>('/cruscotto').catch(() => null),
  ]);
  return { sistema, crmCollegato: cruscotto?.crm_collegato ?? null };
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="recap-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Sistema() {
  const { ruolo } = useSession();
  const state = useLoader(loadSystem, 'sistema');
  const data = state.data;
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t.titolo}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
      </div>
      {state.loading && data === null ? <Spinner /> : null}
      {state.error === null ? null : (
        <div className="alert" role="alert">
          <span>{state.error}</span>
          <button type="button" className="btn" onClick={state.reload}>
            {t.riprova}
          </button>
        </div>
      )}
      {data === null ? null : (
        <div className="system-grid">
          <section className="card section-card" aria-labelledby="sys-info">
            <h2 id="sys-info" className="card-title">
              {t.informazioni}
            </h2>
            <dl className="recap">
              <Row label={t.versione}>{data.sistema.versione}</Row>
              <Row label={t.avvio}>{formatDateTime(data.sistema.avvio_il)}</Row>
              {data.sistema.database === null ? null : (
                <Row label={t.percorso}>
                  <span className="mono wrap">{data.sistema.database.percorso}</span>
                </Row>
              )}
            </dl>
          </section>
          <section className="card section-card" aria-labelledby="sys-crm">
            <h2 id="sys-crm" className="card-title">
              {t.crm}
            </h2>
            {data.crmCollegato === false ? (
              <p className="section-text">
                <strong>{t.crmNonCollegato}.</strong> {t.crmNonCollegatoTesto}
              </p>
            ) : null}
            <dl className="recap">
              {data.crmCollegato === true ? <Row label={t.crm}>{t.crmCollegato}</Row> : null}
              <Row label={t.inCoda}>{formatQty(data.sistema.outbox.in_coda)}</Row>
              <Row label={t.inErrore}>{formatQty(data.sistema.outbox.in_errore)}</Row>
              <Row label={t.ultimoErrore}>
                {data.sistema.outbox.ultimo_errore ?? (
                  <span className="cell-sub">{t.nessunErrore}</span>
                )}
              </Row>
            </dl>
          </section>
        </div>
      )}
      {roleHoldsScope(ruolo, 'wms:admin') ? <Tokens /> : null}
    </>
  );
}
