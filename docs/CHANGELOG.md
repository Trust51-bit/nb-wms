# Changelog

Formato: per milestone, voci in italiano semplice.

## M1 · Registro, saldi, riserve, ubicazioni, audit e collegamento CRM

- Ogni operazione di magazzino passa da un unico motore dei comandi: controlla i permessi, lavora in un'unica transazione, scrive registro movimenti, saldi, audit e avvisi per il CRM. Ripetere una richiesta con la stessa chiave restituisce lo stesso esito senza rifare l'operazione.
- Registro movimenti immutabile: le correzioni si fanno con uno storno (solo amministratore). Da questa versione anche il database rifiuta modifiche e cancellazioni dei movimenti.
- Comandi di giacenza: spostamento nella stessa sede, blocco con motivo, rilascio, rettifiche autorizzate, storno. I saldi non diventano mai negativi e sono scritti come valori arrotondati.
- Riserve: si riserva solo merce libera della stessa sede; se un blocco o una rettifica scoprono una riserva, si apre un'anomalia con gli ordini coinvolti (C-29).
- Articoli a seriale: ogni movimento indica l'esemplare, che segue ubicazione e stato.
- Ubicazioni: creazione e modifica, generatore per corsie, scaffali, livelli e posizioni (fino a 2.000 per volta), import da CSV anche salvato da Excel, tutto o niente.
- Anagrafiche dal CRM (sedi, articoli, fornitori, clienti, corrieri, ordini con righe) con gli stessi identificativi del CRM.
- Verifica notturna dei saldi: ricalcola dal registro e apre un'anomalia per ogni differenza; si può lanciare anche a mano.
- API REST `/api/v1` con token di integrazione salvati come hash, ambiti, documentazione OpenAPI e riga di comando `nbwms` (avvio del server, gestione token, verifica saldi).
- Avvisi firmati al CRM in tempo reale a ogni variazione di giacenza, con nuovi tentativi se il CRM non risponde; guida per chi sviluppa il CRM in `docs/api/CRM.md`.
- Indice sulla data dei movimenti, per ricerche ed esportazioni per periodo veloci anche dopo anni di lavoro.
- Codici più lunghi di 512 caratteri rifiutati subito con un messaggio chiaro: un valore enorme non blocca più l'applicazione.
- Corretto: il comando `nbwms` si chiudeva all'avvio; ora un test avvia il programma vero.

## M0 · Fondamenta

- Repository monorepo (npm workspaces) con i pacchetti `shared`, `db`, `domain`, `devices`, `mcp` e le app `server`, `web`, `desktop`.
- Controlli automatici (CI) su Linux, macOS e Windows con Node 26: verifica dei tipi, stile del codice, test.
- Codici in maiuscolo (C-27): una sola funzione normalizza seriali, barcode e codici; il separatore GS1 resta intatto.
- Database SQLite (C-28) tramite `node:sqlite`, senza addon nativi: transazioni sicure con due operatori contemporanei, errori chiari sui vincoli, date e valori mancanti gestiti senza perdite silenziose.
- Modello dati completo: 11 anagrafiche e le 44 tabelle del modello v3, con viste di disponibilità e avanzamento dei carichi e dati di base. Gli aggiornamenti del database si applicano tutti o nessuno; un database creato da una versione più recente viene rifiutato con un messaggio chiaro.
- Tipi TypeScript generati dal database, con un test che segnala se non sono aggiornati.
- Dopo la revisione finale: valori non validi rifiutati con errore chiaro invece di essere salvati male; errore immediato invece di blocco se il database è usato in modo scorretto dentro una transazione; apertura sicura di un file che non è un database.
