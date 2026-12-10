import type { ReactNode } from 'react';

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  numeric?: boolean;
};

/** `col-<key>` lets the stylesheet keep codes, places and the actions column on one line. */
function cellClass(column: Pick<Column<unknown>, 'key' | 'numeric'>): string {
  return column.numeric ? `num col-${column.key}` : `col-${column.key}`;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  rowClass,
  caption,
  tall = false,
}: {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  rowClass?: (row: T) => string | undefined;
  caption: string;
  /** Fill the page height instead of the compact card height. */
  tall?: boolean;
}) {
  return (
    <div className={tall ? 'table-wrap table-wrap-tall' : 'table-wrap'}>
      <table className="table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cellClass(c)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={rowClass?.(row)}>
              {columns.map((c) => (
                <td key={c.key} className={cellClass(c)}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
