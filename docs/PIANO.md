# Piano · Milestone M1 · Registro, saldi, riserve, ubicazioni, audit, CRM (in chiusura)

Aggiornato: 2026-12-09 · Riferimenti: `docs/superpowers/specs/2026-12-09-m1-registro-saldi-crm-design.md` (design), `docs/superpowers/plans/2026-12-09-m1-registro-saldi-crm.md` (piano tecnico passo passo), `docs/report/M1.md` (report).

## Obiettivo

Motore dei comandi di dominio con registro immutabile, saldi, riserve, ubicazioni e audit; API REST per il CRM (anagrafiche in ingresso, giacenze in lettura) e avvisi firmati in tempo reale tramite outbox.

## Attività

| # | Attività | Ruolo | Dipende da | Test che dimostra il completamento | Decisioni coinvolte | Stato |
|---|---|---|---|---|---|---|
| 1 | Migrazione 0009, fondamenta condivise (errori, permessi, quantità) | Database, Dominio | M0 | `m0009.test.ts`, `permissions.test.ts`, `quantity.test.ts` | T-05, T-07 | fatto |
| 2 | Ledger, unico scrittore di movimenti e saldi | Dominio | 1 | `rules.test.ts`, `write.test.ts`, `single-writer.test.ts` (R-19, R-20, R-21, R-23) | T-05 | fatto |
| 3 | Motore dei comandi: idempotenza, audit, outbox | Dominio | 2 | `engine.test.ts` (R-36, R-37, R-38) | — | fatto |
| 4 | Comandi di giacenza e riserve, storno | Dominio | 3 | `stock.test.ts`, `reservations.test.ts`, `reversal.test.ts` (R-20, R-22, C-29) | C-29 | fatto |
| 5 | Comandi sulle ubicazioni, generatore, import CSV | Dominio | 3 | `locations.test.ts` | C-27 | fatto |
| 6 | Anagrafiche dal CRM, verifica notturna dei saldi | Dominio | 3 | `master-data.test.ts`, `reconcile.test.ts` (S22) | D-03 | fatto |
| 7 | Server HTTP, autenticazione, API, OpenAPI, CLI | Dominio e backend | 4–6 | `auth.test.ts`, `api.test.ts`, `openapi.test.ts`, `cli.test.ts` | T-07 | fatto |
| 8 | Worker outbox, firma degli avvisi, job notturno | Dominio e backend | 7 | `outbox-worker.test.ts`, `scheduler.test.ts` | D-03 | fatto |
| 9a | Guida per il CRM | Orchestratore | 7–8 | `docs/api/CRM.md` | D-03 | fatto |
| 9b | Rinforzi emersi dai test di carico e di crash: trigger sul registro, indice sulla data, limite dei codici | Database | 2 | `m0010.test.ts`, `codes.test.ts` (R-20, T-08, T-09) | T-08, T-09 | fatto |
| 9c | DECISIONS, CHANGELOG, report M1, correzione del crash di `nbwms` all'avvio | Orchestratore | 1–9b | copertura ≥ 80% su `domain`, `shared`, `server` | tutte | fatto |
| 9d | CI verde sui tre sistemi per il branch di chiusura | Packaging e CI | 9c | GitHub Actions | — | da fare: serve il push del branch |

## Decisioni aperte che toccano M1

Nessuna blocca M1. D-03 resta aperta solo per gli ordini ai fornitori del riordino (M6).

## Limiti noti

- La CI gira su GitHub Actions (repository privato): i minuti macOS e Windows consumano la quota del piano GitHub. Sull'ultimo commit di `m1-registro-saldi-crm` Linux e Windows sono verdi, macOS era ancora in coda.
- `node:sqlite` è sincrono: la verifica notturna dei saldi e le esportazioni grandi tengono occupato il server mentre girano (vedi Rischi nel report M1).
