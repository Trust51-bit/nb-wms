import { useState } from 'react';
import { formatQty } from '../format.js';
import type { DisponibilitaRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { ActionPanel } from './ActionPanel.js';
import { type OrderOption, OrderPicker } from './OrderPicker.js';
import { articleOf, fieldMessage, type Problems, panelError } from './panelProps.js';
import { type ArticleOption, ArticlePicker, SiteSelect, useSites } from './pickers.js';
import { QuantityField } from './QuantityField.js';
import { parseQuantity } from './quantity.js';
import { useCommand } from './useCommand.js';

const t = testi.azioni;
const SHOWN_FIELDS = ['id_articolo', 'id_sede', 'quantita', 'id_ordine_cliente'];

/** `row` is the availability row the panel was opened on, or null for a free "new reservation". */
export function Reserve({
  row,
  onClose,
  onDone,
}: {
  row: DisponibilitaRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const command = useCommand('reserve', onDone);
  const sites = useSites();
  const [article, setArticle] = useState<ArticleOption | null>(
    row === null ? null : articleOf(row),
  );
  const [site, setSite] = useState<number | null>(row?.id_sede ?? null);
  const [quantity, setQuantity] = useState('');
  const [order, setOrder] = useState<OrderOption | null>(null);
  const [problems, setProblems] = useState<Problems>({});

  const submit = () => {
    const found: Record<string, string> = {};
    const qty = parseQuantity(quantity);
    if (!qty.ok) found.quantita = qty.message;
    if (article === null) found.id_articolo = t.errori.articolo;
    if (site === null) found.id_sede = t.errori.sede;
    setProblems(found);
    if (!qty.ok || article === null || site === null) return;
    void command.submit({
      id_articolo: article.id_articolo,
      id_sede: site,
      quantita: qty.value,
      ...(order === null ? {} : { id_ordine_cliente: order.id_ordine }),
    });
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);

  const typed = parseQuantity(quantity);
  const uncovered =
    row !== null && site === row.id_sede && typed.ok && typed.value > Math.max(row.libera, 0);

  return (
    <ActionPanel
      title={t.riservaTitolo}
      intro={t.riservaTesto}
      pending={command.pending}
      error={panelError(command, SHOWN_FIELDS)}
      onSubmit={submit}
      onClose={onClose}
      submitLabel={t.riserva}
    >
      <ArticlePicker
        value={article}
        onChange={setArticle}
        locked={row !== null}
        error={msg('id_articolo')}
      />
      <SiteSelect
        value={site}
        onChange={setSite}
        sites={sites}
        locked={row !== null}
        error={msg('id_sede')}
      />
      <QuantityField
        value={quantity}
        onChange={setQuantity}
        error={msg('quantita')}
        hint={
          row === null ? undefined : `${testi.disponibilita.colLibera}: ${formatQty(row.libera)}`
        }
      />
      <OrderPicker
        label={testi.riserve.ordineFacoltativo}
        hint={testi.riserve.ordineHint}
        value={order}
        onChange={setOrder}
        error={msg('id_ordine_cliente')}
      />
      {uncovered ? <div className="alert alert-warn">{t.riservaScopertaAvviso}</div> : null}
    </ActionPanel>
  );
}
