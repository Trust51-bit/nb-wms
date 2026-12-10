# Piano · Milestone M1 · Registro movimenti, saldi, riserve, CRM (chiusa)

Aggiornato: 2026-12-09 · Riferimenti: `docs/superpowers/specs/2026-12-09-m1-registro-saldi-crm-design.md` (design), `docs/superpowers/plans/2026-12-09-m1-registro-saldi-crm.md` (piano tecnico), `docs/report/M1.md`, `docs/api/CRM.md`.

## Obiettivo

Un unico punto che modifica le giacenze (comandi di dominio con transazione, idempotenza e audit), riserve, ubicazioni, anagrafiche ricevute dal CRM, API REST con token, avvisi firmati al CRM e verifica notturna dei saldi. Nessuna interfaccia grafica e nessun login di persone (M2).

## Attività

| # | Attività | Ruolo | Dipende da | Test che dimostra il completamento | Regole / decisioni |
|---|---|---|---|---|---|
| 1 | Tipi condivisi, permessi, errori, migrazione di base | Dominio | M0 | test su `permissions`, errori, locale italiana di Zod | C-29 (tipo anomalia), `wms:anagrafiche` |
| 2 | Registro movimenti e saldi (unico scrittore) | Dominio | 1 | test del registro: saldo mai negativo, esemplari, trasferimenti | R-20, R-21, R-36, T-10 |
| 3 | Motore dei comandi: transazione, idempotenza, audit, outbox | Dominio | 2 | test del motore (replay, chiave riusata, rollback) | R-36, R-38 |
| 4 | Comandi di stock: sposta, blocca, sblocca, rettifica, storno, riserva, rilascio | Dominio | 3 | test per comando e per regola | R-22, R-23 (parte), C-29, T-09 |
| 5 | Ubicazioni: crea, modifica, genera, importa CSV | Dominio | 3 | test su `locations` e CSV | R-20 |
| 6 | Anagrafiche dal CRM e riconciliazione saldi | Dominio | 3 | test `master-data` e `reconcile` | D-03, T-11, T-13 |
| 7 | Server HTTP, token, API di lettura e comandi, OpenAPI, CLI | Server | 3–6 | test API/auth/CLI/config/OpenAPI | T-12, T-14, T-15 |
| 8 | Avvisi firmati al CRM (outbox) e verifica notturna | Server | 7 | test del lavoratore e dello scheduler | D-03 |
| 9 | Guida CRM, decisioni, report | Orchestratore | 1–8 | copertura ≥ 80% su `domain`, `shared`, `server`; CI verde | tutte |

## Decisioni aperte che toccano M1

D-03 chiusa, salvo la destinazione degli ordini fornitori del riordino (M6). Nessuna decisione aperta ha bloccato M1.

## Limiti noti

- Nessun limite di richieste al secondo (rate limiting), nessun CORS/OPTIONS per browser: solo controllo `Origin`.
- `giacenze` e `disponibilita` non sono paginate.
- Solo HTTP; nessun login di persone (M2). Token gestiti da CLI senza audit (T-14).
- Trasferimenti tra sedi rifiutati fino a M4.
- Eseguibile `nbwms` come lanciatore di sviluppo; pacchetto di produzione in M7.
- Consegna degli avvisi "almeno una volta": il CRM deve scartare i doppioni.
