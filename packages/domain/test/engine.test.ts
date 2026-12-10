import { DomainError, z } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyMovements,
  type CommandContext,
  defineCommand,
  enqueueStockChanged,
  executeCommand,
  openAnomaly,
} from '../src/index.js';
import { balanceOf, createFixture, type Fixture, seedStock } from './fixtures.js';

const adjustSchema = z.object({
  idArticolo: z.number().int().positive(),
  idUbicazione: z.number().int().positive(),
  quantita: z.number().positive(),
});

/** Test command: loads stock with an ADJUSTMENT_IN and audits the balance before/after. */
const adjustIn = defineCommand({
  name: 'MoveStock',
  schema: adjustSchema,
  run: async (trx, input, ctx) => {
    const prima = await readBalance(trx, input.idArticolo, input.idUbicazione);
    const { movementIds, touched } = await applyMovements(trx, ledgerCtx(ctx), [
      {
        tipo: 'ADJUSTMENT_IN',
        idArticolo: input.idArticolo,
        quantita: input.quantita,
        idUbicazioneA: input.idUbicazione,
        statoA: 'disponibile',
      },
    ]);
    const dopo = await readBalance(trx, input.idArticolo, input.idUbicazione);
    return {
      result: { movementIds },
      audit: {
        entita: 'MOVIMENTO_STOCK',
        idEntita: movementIds[0],
        prima: { quantita: prima },
        dopo: { quantita: dopo },
      },
      touched,
    };
  },
});

/** Test command: takes stock out with an ADJUSTMENT_OUT. */
const adjustOut = defineCommand({
  name: 'MoveStock',
  schema: adjustSchema,
  run: async (trx, input, ctx) => {
    const { movementIds, touched } = await applyMovements(trx, ledgerCtx(ctx), [
      {
        tipo: 'ADJUSTMENT_OUT',
        idArticolo: input.idArticolo,
        quantita: input.quantita,
        idUbicazioneDa: input.idUbicazione,
        statoDa: 'disponibile',
      },
    ]);
    return { result: { movementIds }, audit: {}, touched };
  },
});

/** Test command: enqueues the stock event itself, then fails. */
const failsAfterEnqueue = defineCommand({
  name: 'MoveStock',
  schema: adjustSchema,
  run: async (trx, input, ctx) => {
    const { touched } = await applyMovements(trx, ledgerCtx(ctx), [
      {
        tipo: 'ADJUSTMENT_IN',
        idArticolo: input.idArticolo,
        quantita: input.quantita,
        idUbicazioneA: input.idUbicazione,
        statoA: 'disponibile',
      },
    ]);
    await enqueueStockChanged(trx, touched);
    throw new DomainError('SALDO_INSUFFICIENTE', 'Fallimento di prova.');
  },
});

function ledgerCtx(ctx: CommandContext) {
  return { actor: ctx.actor, origin: ctx.origin, idempotencyKey: ctx.idempotencyKey };
}

async function readBalance(
  trx: Parameters<typeof adjustIn.run>[0],
  idArticolo: number,
  idUbicazione: number,
): Promise<number> {
  const row = await trx
    .selectFrom('SALDO_STOCK')
    .select('quantita')
    .where('id_articolo', '=', idArticolo)
    .where('id_ubicazione', '=', idUbicazione)
    .where('stato_stock', '=', 'disponibile')
    .executeTakeFirst();
  return row?.quantita ?? 0;
}

describe('executeCommand', () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await createFixture();
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  function ctx(overrides: Partial<CommandContext> = {}): CommandContext {
    return {
      db: fx.db,
      actor: fx.actor,
      origin: 'ui',
      idempotencyKey: 'cmd-1',
      ...overrides,
    };
  }

  function input(quantita = 5, idUbicazione = fx.locations.shelfA) {
    return { idArticolo: fx.articles.bulk, idUbicazione, quantita };
  }

  async function count(
    table: 'MOVIMENTO_STOCK' | 'AUDIT_EVENTO' | 'OUTBOX_EVENTO' | 'COMANDO_ESEGUITO',
  ): Promise<number> {
    const row = await fx.db
      .selectFrom(table)
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirstOrThrow();
    return row.n;
  }

  async function nothingWritten(): Promise<void> {
    expect(await count('MOVIMENTO_STOCK')).toBe(0);
    expect(await count('AUDIT_EVENTO')).toBe(0);
    expect(await count('OUTBOX_EVENTO')).toBe(0);
    expect(await count('COMANDO_ESEGUITO')).toBe(0);
  }

  async function failure(promise: Promise<unknown>): Promise<DomainError> {
    const error = await promise.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DomainError);
    return error as DomainError;
  }

  it('R-36 same key and input returns the stored result without new movements', async () => {
    const first = await executeCommand(ctx(), adjustIn, input());
    const second = await executeCommand(ctx(), adjustIn, input());

    expect(second).toEqual(first);
    expect(await count('MOVIMENTO_STOCK')).toBe(1);
    expect(await count('AUDIT_EVENTO')).toBe(1);
    expect(await count('OUTBOX_EVENTO')).toBe(1);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(5);
  });

  it('R-36 input with the same content in a different key order is the same request', async () => {
    await executeCommand(ctx(), adjustIn, input());
    const reordered = {
      quantita: 5,
      idUbicazione: fx.locations.shelfA,
      idArticolo: fx.articles.bulk,
    };

    await executeCommand(ctx(), adjustIn, reordered);

    expect(await count('MOVIMENTO_STOCK')).toBe(1);
  });

  it('R-36 same key with different input → CHIAVE_IDEMPOTENZA_RIUSATA', async () => {
    await executeCommand(ctx(), adjustIn, input(5));

    const error = await failure(executeCommand(ctx(), adjustIn, input(6)));

    expect(error.code).toBe('CHIAVE_IDEMPOTENZA_RIUSATA');
    expect(await count('MOVIMENTO_STOCK')).toBe(1);
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(5);
  });

  it('R-36 same key used by another command → CHIAVE_IDEMPOTENZA_RIUSATA', async () => {
    await executeCommand(ctx(), adjustIn, input(5));
    const otherCommand = { ...adjustIn, name: 'BlockStock' as const };

    const error = await failure(executeCommand(ctx(), otherCommand, input(5)));

    expect(error.code).toBe('CHIAVE_IDEMPOTENZA_RIUSATA');
  });

  it('R-38 every command writes an AUDIT_EVENTO with actor, origin and before/after', async () => {
    await executeCommand(ctx({ origin: 'mcp', ip: '10.0.0.7' }), adjustIn, input(5));

    const audit = await fx.db.selectFrom('AUDIT_EVENTO').selectAll().executeTakeFirstOrThrow();
    const movement = await fx.db
      .selectFrom('MOVIMENTO_STOCK')
      .select('id_movimento')
      .executeTakeFirstOrThrow();
    expect(audit).toMatchObject({
      attore_tipo: 'utente',
      id_utente: fx.technicianId,
      id_token: null,
      azione: 'MoveStock',
      entita: 'MOVIMENTO_STOCK',
      id_entita: movement.id_movimento,
      origine: 'mcp',
      ip: '10.0.0.7',
    });
    expect(JSON.parse(audit.prima ?? 'null')).toEqual({ quantita: 0 });
    expect(JSON.parse(audit.dopo ?? 'null')).toEqual({ quantita: 5 });
  });

  it('R-38 an integration actor is audited with its token', async () => {
    const token = await fx.db
      .insertInto('TOKEN_ACCESSO')
      .values({
        nome: 'CRM',
        tipo: 'integrazione',
        hash_token: 'hash',
        ambiti: '["wms:stock"]',
        id_utente_tecnico: fx.technicianId,
        creato_da: fx.technicianId,
      })
      .returning('id_token')
      .executeTakeFirstOrThrow();
    const actor = {
      kind: 'integrazione' as const,
      userId: fx.technicianId,
      tokenId: token.id_token,
      scopes: ['wms:stock' as const],
    };

    await executeCommand(ctx({ actor, origin: 'api' }), adjustIn, input());

    const audit = await fx.db.selectFrom('AUDIT_EVENTO').selectAll().executeTakeFirstOrThrow();
    expect(audit).toMatchObject({
      attore_tipo: 'integrazione',
      id_token: token.id_token,
      id_utente: fx.technicianId,
      origine: 'api',
    });
  });

  it('invalid input → ERRORE_VALIDAZIONE with Italian field messages, nothing written', async () => {
    const error = await failure(
      executeCommand(ctx(), adjustIn, { idArticolo: fx.articles.bulk, quantita: -1 }),
    );

    expect(error.code).toBe('ERRORE_VALIDAZIONE');
    expect(Object.keys(error.fields ?? {}).sort()).toEqual(['idUbicazione', 'quantita']);
    expect(error.fields?.quantita).toMatch(/troppo piccolo|maggiore/i);
    expect(error.fields?.idUbicazione).toMatch(/input non valido|atteso/i);
    await nothingWritten();
  });

  it('invalid nested input reports the dotted field path', async () => {
    const nested = defineCommand({
      name: 'MoveStock',
      schema: z.object({ riga: z.object({ quantita: z.number() }) }),
      run: async () => ({ result: null, audit: {} }),
    });

    const error = await failure(executeCommand(ctx(), nested, { riga: { quantita: 'x' } }));

    expect(Object.keys(error.fields ?? {})).toEqual(['riga.quantita']);
  });

  it('an empty idempotency key → ERRORE_VALIDAZIONE, nothing written', async () => {
    const error = await failure(executeCommand(ctx({ idempotencyKey: ' ' }), adjustIn, input()));

    expect(error.code).toBe('ERRORE_VALIDAZIONE');
    expect(error.fields).toHaveProperty('chiave_idempotenza');
    await nothingWritten();
  });

  it('unauthorized role → NON_AUTORIZZATO, nothing written', async () => {
    const actor = {
      kind: 'utente' as const,
      userId: fx.technicianId,
      role: 'consultazione' as const,
    };

    const error = await failure(executeCommand(ctx({ actor }), adjustIn, input()));

    expect(error.code).toBe('NON_AUTORIZZATO');
    await nothingWritten();
  });

  it('I-6 an unauthorized actor with invalid input gets NON_AUTORIZZATO, not the schema', async () => {
    const actor = {
      kind: 'utente' as const,
      userId: fx.technicianId,
      role: 'consultazione' as const,
    };

    const error = await failure(executeCommand(ctx({ actor }), adjustIn, { idArticolo: 'x' }));

    expect(error.code).toBe('NON_AUTORIZZATO');
    expect(error.fields).toBeUndefined();
  });

  it('outbox: one stock.cambiato per touched pair with final V_DISPONIBILITA values', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfB,
      stato: 'bloccato',
      quantita: 2,
    });
    await executeCommand(ctx({ idempotencyKey: 'a' }), adjustIn, input(5));
    await executeCommand(ctx({ idempotencyKey: 'b' }), adjustIn, input(3, fx.locations.shelfB));

    const events = await fx.db
      .selectFrom('OUTBOX_EVENTO')
      .selectAll()
      .orderBy('id_evento')
      .execute();
    expect(events).toHaveLength(2);
    expect(events.map((e) => [e.tipo, e.stato])).toEqual([
      ['stock.cambiato', 'da_inviare'],
      ['stock.cambiato', 'da_inviare'],
    ]);
    const last = JSON.parse(events[1]?.payload ?? '{}');
    expect(last).toMatchObject({
      id_articolo: fx.articles.bulk,
      id_sede: fx.siteId,
      fisica: 10,
      in_controllo: 0,
      bloccata: 2,
      disponibile: 8,
      riservata: 0,
      libera: 8,
    });
    expect(typeof last.aggiornato_il).toBe('string');
    expect(last).not.toHaveProperty('sequenza');
  });

  it('outbox: distinct pairs only, zeros when the pair is missing from the view', async () => {
    await fx.db.transaction().execute(async (trx) => {
      const pair = { idArticolo: fx.articles.serial, idSede: fx.otherSiteId };
      await enqueueStockChanged(trx, [pair, { ...pair }]);
    });

    const events = await fx.db.selectFrom('OUTBOX_EVENTO').select('payload').execute();
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]?.payload ?? '{}')).toMatchObject({
      id_articolo: fx.articles.serial,
      id_sede: fx.otherSiteId,
      fisica: 0,
      in_controllo: 0,
      bloccata: 0,
      disponibile: 0,
      riservata: 0,
      libera: 0,
    });
  });

  it('outbox: a command failing after enqueue leaves no event', async () => {
    const onCommitted = vi.fn();

    const error = await failure(executeCommand(ctx({ onCommitted }), failsAfterEnqueue, input()));

    expect(error.code).toBe('SALDO_INSUFFICIENTE');
    await nothingWritten();
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it('R-37 two concurrent commands on the last unit: first wins, second gets SALDO_INSUFFICIENTE', async () => {
    await seedStock(fx, {
      idArticolo: fx.articles.bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 1,
    });

    const [first, second] = await Promise.allSettled([
      executeCommand(ctx({ idempotencyKey: 'op-1' }), adjustOut, input(1)),
      executeCommand(ctx({ idempotencyKey: 'op-2' }), adjustOut, input(1)),
    ]);

    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    const reason = second.status === 'rejected' ? second.reason : undefined;
    expect(reason).toBeInstanceOf(DomainError);
    expect((reason as DomainError).code).toBe('SALDO_INSUFFICIENTE');
    expect(await balanceOf(fx.db, fx.articles.bulk, fx.locations.shelfA, 'disponibile')).toBe(0);
    expect(await count('COMANDO_ESEGUITO')).toBe(1);
  });

  it('onCommitted is called once after commit, never after rollback', async () => {
    // Reading through the outer handle would throw DB_REENTRANT_CONNECTION inside the
    // transaction, so a successful probe proves the commit has happened.
    const probes: Promise<number>[] = [];
    const onCommitted = vi.fn(() => {
      probes.push(count('COMANDO_ESEGUITO'));
    });

    await executeCommand(ctx({ onCommitted }), adjustIn, input());
    await executeCommand(ctx({ onCommitted }), adjustIn, input());
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(await Promise.all(probes)).toEqual([1]);

    const rejected = await failure(
      executeCommand(ctx({ onCommitted, idempotencyKey: 'out' }), adjustOut, input(99)),
    );
    expect(rejected.code).toBe('SALDO_INSUFFICIENTE');
    expect(onCommitted).toHaveBeenCalledTimes(1);
  });

  it('stores the command result as JSON in COMANDO_ESEGUITO', async () => {
    const result = await executeCommand(ctx(), adjustIn, input());

    const row = await fx.db.selectFrom('COMANDO_ESEGUITO').selectAll().executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      chiave_idempotenza: 'cmd-1',
      comando: 'MoveStock',
      id_utente: fx.technicianId,
    });
    expect(row.impronta_input).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(row.esito)).toEqual(result);
  });
});

describe('openAnomaly', () => {
  it('opens an anomaly and returns its id', async () => {
    const fx = await createFixture();
    try {
      const id = await fx.db.transaction().execute((trx) =>
        openAnomaly(trx, {
          tipo: 'RISERVA_SCOPERTA',
          contesto: 'stock',
          idSede: fx.siteId,
          descrizione: 'Riserva scoperta di prova',
          idUtente: fx.technicianId,
        }),
      );

      const row = await fx.db
        .selectFrom('ANOMALIA')
        .selectAll()
        .where('id_anomalia', '=', id)
        .executeTakeFirstOrThrow();
      expect(row).toMatchObject({
        tipo: 'RISERVA_SCOPERTA',
        contesto: 'stock',
        id_sede: fx.siteId,
        stato: 'aperta',
        id_unita_prodotto: null,
        id_utente: fx.technicianId,
      });
    } finally {
      await fx.handle.close();
    }
  });
});
