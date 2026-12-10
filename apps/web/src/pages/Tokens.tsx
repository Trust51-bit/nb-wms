import { useState } from 'react';
import { CreateToken } from '../actions/CreateToken.js';
import { ApiError, api } from '../api.js';
import { Badge, type BadgeTone } from '../components/Badge.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { type Column, DataTable } from '../components/DataTable.js';
import { EmptyState } from '../components/EmptyState.js';
import { Spinner } from '../components/Spinner.js';
import { useToast } from '../components/Toast.js';
import { formatDate, formatDateTime } from '../format.js';
import { testi } from '../testi.js';
import { useLoader } from '../useLoader.js';

const t = testi.token;

type TokenRow = {
  id_token: number;
  nome: string;
  ambiti: string[];
  scade_il: string | null;
  revocato_il: string | null;
  creato_il: string;
};

type TokenState = 'attivo' | 'revocato' | 'scaduto';

export function tokenState(
  row: Pick<TokenRow, 'scade_il' | 'revocato_il'>,
  now = Date.now(),
): TokenState {
  if (row.revocato_il !== null) return 'revocato';
  if (row.scade_il !== null && Date.parse(row.scade_il) <= now) return 'scaduto';
  return 'attivo';
}

const STATE_TONE: Record<TokenState, BadgeTone> = {
  attivo: 'disponibile',
  revocato: 'bloccato',
  scaduto: 'neutro',
};

/** The admin-only token management card of the Sistema screen. */
export function Tokens() {
  const toast = useToast();
  const tokens = useLoader(() => api.get<TokenRow[]>('/token'), 'token');
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<TokenRow | null>(null);
  const [pending, setPending] = useState(false);

  const revoke = async () => {
    if (revoking === null || pending) return;
    setPending(true);
    try {
      await api.send('POST', `/token/${revoking.id_token}/revoca`, undefined, { silent401: false });
      toast(t.revocato_ok, 'successo');
    } catch (error) {
      toast(error instanceof ApiError ? error.messaggio : testi.comuni.errore, 'errore');
    } finally {
      setPending(false);
      setRevoking(null);
      tokens.reload();
    }
  };

  const columns: Column<TokenRow>[] = [
    {
      key: 'nome',
      header: t.colNome,
      render: (r) => <span className="cell-strong mono">{r.nome}</span>,
    },
    {
      key: 'ambiti',
      header: t.colAmbiti,
      render: (r) => (
        <span className="badge-group">
          {r.ambiti.map((scope) => (
            <Badge key={scope}>{t.ambitiNomi[scope] ?? scope}</Badge>
          ))}
        </span>
      ),
    },
    {
      key: 'scadenza',
      header: t.colScadenza,
      render: (r) =>
        r.scade_il === null ? (
          <span className="cell-sub">{t.senzaScadenza}</span>
        ) : (
          formatDate(r.scade_il)
        ),
    },
    {
      key: 'stato',
      header: t.colStato,
      render: (r) => {
        const state = tokenState(r);
        return <Badge tone={STATE_TONE[state]}>{t[state]}</Badge>;
      },
    },
    {
      key: 'creato',
      header: t.colCreato,
      render: (r) => <span className="nowrap">{formatDateTime(r.creato_il)}</span>,
    },
    {
      key: 'azioni',
      header: testi.elenco.azioni,
      render: (r) =>
        r.revocato_il === null ? (
          <div className="row-actions">
            <button type="button" className="btn btn-sm" onClick={() => setRevoking(r)}>
              {t.revoca}
            </button>
          </div>
        ) : null,
    },
  ];

  return (
    <section className="card section-card" aria-labelledby="token-title">
      <div className="card-head">
        <h2 id="token-title" className="card-title">
          {t.titolo}
        </h2>
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          {t.nuovo}
        </button>
      </div>
      <p className="section-text">{t.testo}</p>
      {tokens.loading && tokens.data === null ? <Spinner /> : null}
      {tokens.error === null ? null : (
        <div className="alert" role="alert">
          <span>{tokens.error}</span>
          <button type="button" className="btn" onClick={tokens.reload}>
            {testi.elenco.riprova}
          </button>
        </div>
      )}
      {tokens.data === null ? null : tokens.data.length === 0 ? (
        <EmptyState icon="lock" title={t.nessuno} text={t.nessunoTesto} />
      ) : (
        <DataTable
          caption={t.titolo}
          columns={columns}
          rows={tokens.data}
          rowKey={(r) => r.id_token}
        />
      )}
      {creating ? (
        <CreateToken key="new" onClose={() => setCreating(false)} onDone={tokens.reload} />
      ) : null}
      <ConfirmDialog
        open={revoking !== null}
        title={t.revocaTitolo}
        text={revoking === null ? '' : t.revocaTesto(revoking.nome)}
        confirmLabel={t.revocaConferma}
        danger
        pending={pending}
        onConfirm={() => void revoke()}
        onCancel={() => (pending ? undefined : setRevoking(null))}
      />
    </section>
  );
}
