import { type Column, DataTable } from '../components/DataTable.js';
import { EmptyState } from '../components/EmptyState.js';
import { Spinner } from '../components/Spinner.js';
import { testi } from '../testi.js';
import type { PagedList } from '../usePagedList.js';

/**
 * What every paged screen shows under its filters: spinner on first load, the error with a retry
 * button, the empty state, the table and "Carica altri". Rows stay visible while a reload runs.
 */
export function ListBody<T>({
  list,
  columns,
  rowKey,
  rowClass,
  caption,
  emptyTitle,
  emptyText,
}: {
  list: PagedList<T>;
  columns: readonly Column<T>[];
  rowKey: (row: T) => string | number;
  rowClass?: (row: T) => string | undefined;
  caption: string;
  emptyTitle: string;
  emptyText: string;
}) {
  const t = testi.elenco;
  if (list.loading && list.rows.length === 0) return <Spinner />;
  if (list.error !== null && list.rows.length === 0) {
    return (
      <div className="alert" role="alert">
        <span>{list.error}</span>
        <button type="button" className="btn" onClick={list.reload}>
          {t.riprova}
        </button>
      </div>
    );
  }
  if (list.rows.length === 0) {
    return (
      <div className="card">
        <EmptyState icon="inbox" title={emptyTitle} text={emptyText} />
      </div>
    );
  }
  return (
    <section className="card" aria-busy={list.loading}>
      <DataTable
        tall
        caption={caption}
        columns={columns}
        rows={list.rows}
        rowKey={rowKey}
        {...(rowClass === undefined ? {} : { rowClass })}
      />
      <div className="list-foot">
        <span className="cell-sub" aria-live="polite">
          {t.righe(list.rows.length)}
          {list.hasMore ? ` · ${t.altreDisponibili.toLowerCase()}` : ''}
        </span>
        {list.error === null ? null : (
          <span className="field-error" role="alert">
            {list.error}
          </span>
        )}
        {list.hasMore ? (
          <button type="button" className="btn" onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore ? t.caricamentoAltri : t.caricaAltri}
          </button>
        ) : null}
      </div>
    </section>
  );
}
