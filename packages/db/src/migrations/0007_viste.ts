import type { Kysely } from 'kysely';
import { runDdl } from './ddl.js';

// v3 §O: availability and load progress views.
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
CREATE VIEW V_DISPONIBILITA AS
SELECT u.id_sede,
       s.id_articolo,
       SUM(s.quantita)                                               AS fisica,
       SUM(CASE WHEN s.stato_stock = 'controllo'   THEN s.quantita ELSE 0 END) AS in_controllo,
       SUM(CASE WHEN s.stato_stock = 'bloccato'    THEN s.quantita ELSE 0 END) AS bloccata,
       SUM(CASE WHEN s.stato_stock = 'disponibile' THEN s.quantita ELSE 0 END) AS disponibile,
       COALESCE(MAX(r.riservata), 0)                                 AS riservata,
       SUM(CASE WHEN s.stato_stock = 'disponibile' THEN s.quantita ELSE 0 END)
         - COALESCE(MAX(r.riservata), 0)                             AS libera
FROM SALDO_STOCK s
JOIN UBICAZIONE u ON u.id_ubicazione = s.id_ubicazione AND u.tipo <> 'transito'
LEFT JOIN (
  SELECT id_articolo, id_sede, SUM(quantita) AS riservata
  FROM RISERVA WHERE stato = 'attiva'
  GROUP BY id_articolo, id_sede
) r ON r.id_articolo = s.id_articolo AND r.id_sede = u.id_sede
GROUP BY u.id_sede, s.id_articolo;

CREATE VIEW V_AVANZAMENTO_CARICO AS
SELECT a.id_carico,
       r.id_documento,
       SUM(a.quantita_allocata) AS prevista,
       COALESCE(SUM(rr.ricevuta), 0) AS ricevuta
FROM ALLOCAZIONE_CARICO_RIGA a
JOIN RIGA_DOCUMENTO_INGRESSO r ON r.id_riga = a.id_riga
LEFT JOIN (
  SELECT id_carico, id_riga, SUM(quantita) AS ricevuta
  FROM RICEVIMENTO_RIGA WHERE stato = 'registrata'
  GROUP BY id_carico, id_riga
) rr ON rr.id_carico = a.id_carico AND rr.id_riga = a.id_riga
GROUP BY a.id_carico, r.id_documento;
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
