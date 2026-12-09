# Piano · Milestone M0 · Fondamenta

Aggiornato: 2026-12-09 · Riferimenti: `docs/superpowers/specs/2026-12-09-m0-fondamenta-design.md` (design), `docs/superpowers/plans/2026-12-09-m0-fondamenta.md` (piano tecnico passo passo).

## Obiettivo

Repository, CI su Linux/macOS/Windows, accesso a SQLite tramite Kysely su `node:sqlite`, migrazioni del modello dati unificato. Nessuna regola di dominio (da M1).

## Attività

| # | Attività | Ruolo | Dipende da | Test che dimostra il completamento | Decisioni coinvolte |
|---|---|---|---|---|---|
| 1 | Scheletro monorepo, CI | Packaging e CI | — | 8 test di fumo; CI verde sui 3 sistemi | C-28 |
| 2 | Normalizzazione dei codici | Dominio | 1 | `C-27 normalizeCode` | C-27 |
| 3 | Adattatore `node:sqlite` per Kysely, apertura DB | Database | 1 | `adapter.test.ts`, `open.test.ts` | C-28, E-04 |
| 4 | Migrazione anagrafiche | Database | 3 | `anagrafiche.test.ts` | T-04, D-03, D-04 |
| 5 | Migrazioni nucleo v3, viste, dati di base | Database | 4 | `v3.test.ts`, `views.test.ts`, `safety.test.ts` | T-04, T-05, E-07 |
| 6 | Tipi Kysely generati | Database | 5 | `types.test.ts` | — |
| 7 | Decisioni, report M0 | Orchestratore | 1–6 | copertura ≥ 80% su `db` e `shared`; CI verde | tutte |

## Decisioni aperte che toccano M0

Nessuna blocca M0. D-01 (forma dell'app desktop: proposta Tauri) va decisa prima di M7. D-03 (meccanismo del tempo reale verso il CRM) va confermata in M1.

## Limiti noti

- La CI gira su GitHub Actions (repository privato): i minuti macOS e Windows consumano la quota del piano GitHub.
