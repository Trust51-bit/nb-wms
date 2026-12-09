# Eseguibile demo con interfaccia grafica · Design

Data: 2026-12-09 · Stato: in approvazione

## Intento

Il gruppo (6 studenti) deve consegnare NB WMS a un professore che lo proverà cercando di bloccarlo. Serve **un eseguibile che con un doppio clic fa partire tutto**: server, database demo già popolato e interfaccia grafica nel browser, senza installare nulla. Deve essere **bello**, completo sulle funzioni che il magazzino ha oggi (M1) e robusto quanto il server (collaudo "cattivo" in corso).

## Decisioni del committente

| Tema | Decisione |
|---|---|
| Forma | Eseguibile unico per sistema (Windows, macOS, Linux) con Node incorporato; nella consegna anche script di avvio di riserva per chi ha Node 26 |
| Interfaccia | Tutte le funzioni di M1 (proposta A, scelta lasciata a Claude) |
| Consegna | 6 zip identiche, una per studente, nome `nb-wms <Nome Cognome>` |

## Obiettivi

1. **Interfaccia web** in `apps/web` (React + Vite, CONTEXT §5.2), in italiano, usabile da tastiera, servita dallo stesso server Fastify (stessa origine: niente CORS).
2. **Accesso delle persone**: login con utente e password, sessione via cookie; il ruolo decide menu e azioni (COMMAND_PERMISSIONS).
3. **Comando `nbwms demo`**: crea o riapre il database demo accanto all'eseguibile, lo popola la prima volta, avvia il server su `127.0.0.1`, apre il browser predefinito, mostra nella finestra del terminale indirizzo e utenti demo.
4. **Eseguibili** per i tre sistemi costruiti dalla CI (Node Single Executable Application), più `avvia.bat`, `avvia.command`, `avvia.sh` di riserva.
5. **README** in italiano: avvio con doppio clic, avvisi di macOS/Windows, uso degli script, utenti demo, cosa provare.

## Schermate

Barra laterale fissa con le sezioni; in alto sede corrente, utente, ruolo, esci, tema chiaro/scuro.

| Schermata | Contenuto | Azioni |
|---|---|---|
| Accesso | logo, utente, password; riquadro "Utenti demo" con credenziali | entra |
| Cruscotto | indicatori: articoli a stock, pezzi disponibili, riservati, bloccati, anomalie aperte, avvisi CRM in coda; ultimi 10 movimenti; articoli con riserva scoperta | link alle sezioni |
| Giacenze | tabella per articolo/ubicazione/stato con ricerca, filtri sede/stato, paginazione | sposta, blocca, rilascia, rettifica (secondo ruolo) da riga |
| Disponibilità | per articolo e sede: fisica, controllo, bloccata, disponibile, riservata, libera (negativa evidenziata, C-29) | riserva |
| Movimenti | storico filtrabile (articolo, ubicazione, causale, periodo), paginato | storna (solo amministratore) |
| Ubicazioni | elenco con stato attiva/bloccata e contenuto | crea, genera (anteprima codici), importa CSV (anteprima errori per riga), modifica |
| Riserve | attive e chiuse, filtro per ordine | nuova riserva, rilascia |
| Anagrafiche | sola lettura: articoli, sedi, clienti, fornitori, ordini con righe (arrivano dal CRM) | — |
| Anomalie | elenco con tipo, stato, descrizione | — (gestione in M2+) |
| Sistema | stato avvisi CRM (in coda, errori), versione, percorso del database; per l'amministratore i token di integrazione (crea, revoca) | — |

Ogni azione apre un pannello laterale con il modulo; errori del server mostrati in italiano accanto al campo (`errore.campi`); conferma per storno e rettifica; ogni invio usa una chiave di idempotenza generata dal client (doppio clic = un solo effetto).

## Aspetto ("bello")

Stile sobrio da gestionale moderno: tipografia di sistema, griglia a 8 px, colori di stato coerenti (controllo = ambra, disponibile = verde, bloccato = rosso, riservato = blu), tabelle dense con intestazione fissa, stati vuoti e caricamento curati, notifiche a comparsa, tema chiaro e scuro, contrasto AA, focus visibile. CSS scritto a mano con variabili (nessuna libreria grafica).

## Accesso (sicurezza)

- Password con `scrypt` di `node:crypto` (nessun addon nativo, E-04), confronto a tempo costante.
- Nuova tabella `SESSIONE` (migrazione): id casuale 32 byte salvato come hash, utente, scadenza (8 h, rinnovo a uso), revoca al logout.
- Cookie `HttpOnly`, `SameSite=Strict`, `Path=/`; `Secure` quando in HTTPS. Le richieste che modificano dati da browser richiedono `Origin` uguale al server (controllo già presente) → protezione CSRF.
- Limite tentativi di login: 5 errori per utente → attesa 30 s (in memoria; nessuna dipendenza).
- Le API continuano ad accettare anche i token di integrazione; per le persone i permessi sono per ruolo (`requireScope` cambia come previsto dal commento M2).
- Utenti demo creati solo nel database demo: `admin` / `demo` (amministratore), `magazzino` / `demo` (tecnico_magazzino), `consulta` / `demo` (consultazione).

## Dati demo

Una sede principale e una secondaria; 3 zone con ~120 ubicazioni generate; ~25 articoli realistici di un'azienda informatica (notebook, monitor, SSD, RAM, cavi; alcuni con seriale e i loro esemplari); giacenze in stati diversi; 3 clienti, 2 fornitori, 4 ordini cliente con righe; 2 riserve attive di cui una scoperta (per mostrare C-29); ~60 movimenti storici. Tutto creato **tramite i comandi** (stesse regole, audit), non con SQL diretto.

## Eseguibile

- Bundle del server con esbuild in un unico file; interfaccia costruita con Vite e incorporata come asset; Single Executable Application di Node 26 (`node --build-sea`).
- `node:sqlite` è incluso in Node: nessun addon nativo.
- Il database demo va in una cartella `nbwms-dati` accanto all'eseguibile (se non scrivibile: cartella dati dell'utente), il percorso è mostrato all'avvio.
- Porta preferita 8420; se occupata, la prima libera. Solo `127.0.0.1`.
- Chiudere la finestra del terminale (o Ctrl+C) ferma il server in modo ordinato.
- La CI costruisce i tre eseguibili e li pubblica come artefatti; uno smoke test avvia ogni eseguibile, attende `/api/v1/openapi.json`, fa login demo e chiude.

## Dipendenze nuove (E-04, da motivare in DECISIONS)

`react`, `react-dom` (interfaccia), `vite`, `@vitejs/plugin-react` (build), `esbuild` (bundle per l'eseguibile), `@playwright/test` (un solo percorso end-to-end in CI Linux). Nessuna libreria di componenti o di stile.

## Test

- API: login/logout/sessione scaduta/tentativi falliti/ruoli (403 per azioni non permesse), nuove letture (cruscotto, anagrafiche, anomalie, stato avvisi).
- `nbwms demo`: database creato e popolato una sola volta, seconda esecuzione non duplica.
- End-to-end Playwright (un percorso): login demo → cruscotto → rettifica → riserva → storno → logout.
- Smoke degli eseguibili in CI sui tre sistemi.

## Non obiettivi

Ricezione merce, prelievo, inventario, etichette, terminali PWA offline (M2+); app Tauri (M7); firma digitale degli eseguibili (avvisi di macOS/Windows documentati nel README).

## Anti-obiettivi

- Un'interfaccia che scrive dati per strade diverse dai comandi.
- Un eseguibile che apre il server su tutte le interfacce di rete.
- Credenziali demo attive su un database non demo.

## Cosa resta a chi costruisce

Struttura dei componenti React, routing (nessuna libreria di routing: hash router minimale), dettagli grafici entro lo stile descritto, nomi dei file.
