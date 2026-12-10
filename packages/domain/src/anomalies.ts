import type { DB } from '@nbwms/db';
import type { Transaction } from 'kysely';

export type AnomalyInput = {
  /** A TIPO_ANOMALIA code, e.g. RISERVA_SCOPERTA. */
  tipo: string;
  contesto: string;
  idSede: number;
  descrizione: string;
  /** The user who raised it (the command's actor). */
  idUtente: number;
  idUnitaProdotto?: number;
};

/** Opens an anomaly (stato `aperta`) inside the caller's transaction and returns its id. */
export async function openAnomaly(trx: Transaction<DB>, a: AnomalyInput): Promise<number> {
  const row = await trx
    .insertInto('ANOMALIA')
    .values({
      tipo: a.tipo,
      contesto: a.contesto,
      id_sede: a.idSede,
      descrizione: a.descrizione,
      id_utente: a.idUtente,
      id_unita_prodotto: a.idUnitaProdotto ?? null,
    })
    .returning('id_anomalia')
    .executeTakeFirstOrThrow();
  return row.id_anomalia;
}
