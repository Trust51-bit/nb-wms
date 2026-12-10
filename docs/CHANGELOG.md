# Changelog

Formato: per milestone, voci in italiano semplice.

## M0 · Fondamenta

- Repository monorepo (npm workspaces) con i pacchetti `shared`, `db`, `domain`, `devices`, `mcp` e le app `server`, `web`, `desktop`.
- Controlli automatici (CI) su Linux, macOS e Windows con Node 26: verifica dei tipi, stile del codice, test.
- Codici in maiuscolo (C-27): una sola funzione normalizza seriali, barcode e codici; il separatore GS1 resta intatto.
- Database SQLite (C-28) tramite `node:sqlite`, senza addon nativi: transazioni sicure con due operatori contemporanei, errori chiari sui vincoli, date e valori mancanti gestiti senza perdite silenziose.
- Modello dati completo: 11 anagrafiche e le 44 tabelle del modello v3, con viste di disponibilità e avanzamento dei carichi e dati di base. Gli aggiornamenti del database si applicano tutti o nessuno; un database creato da una versione più recente viene rifiutato con un messaggio chiaro.
- Tipi TypeScript generati dal database, con un test che segnala se non sono aggiornati.
- Dopo la revisione finale: valori non validi rifiutati con errore chiaro invece di essere salvati male; errore immediato invece di blocco se il database è usato in modo scorretto dentro una transazione; apertura sicura di un file che non è un database.

## M1 · Registro movimenti, saldi, riserve, CRM

- Registro dei movimenti di magazzino e saldi sempre coerenti: ogni spostamento, blocco, rettifica o storno passa da un comando unico che scrive tutto in una sola operazione (o niente), lascia traccia nel registro di audit e non si ripete se il comando viene rinviato.
- Riserve della merce per gli ordini clienti: non si può riservare più della quantità libera. Se dopo una riserva la merce viene bloccata o rettificata, la riserva resta e il magazzino riceve un'anomalia "riserva scoperta" (risposta del committente, C-29).
- Ubicazioni: creazione, modifica, generazione automatica di corsie e scaffali, importazione da CSV.
- Storni: un movimento sbagliato si annulla con un movimento contrario, mai cancellandolo. Merce rimessa in stato "bloccato" richiede sempre il motivo.
- Per ora i trasferimenti tra sedi diverse sono rifiutati: arrivano con M4.
- Collegamento con il CRM: API REST con token (creati da riga di comando e mostrati una sola volta) per ricevere le anagrafiche (sedi, fornitori, corrieri, clienti, articoli, ordini) e leggere giacenze, disponibilità, movimenti, ubicazioni e riserve; specifica OpenAPI pubblica.
- Avvisi in tempo reale al CRM a ogni variazione di giacenza, firmati, con nuovi tentativi per 24 ore e anomalia se non consegnati.
- Verifica notturna dei saldi contro il registro dei movimenti: eventuali differenze diventano anomalie e non vengono mai corrette in silenzio.
- Guida per chi sviluppa il CRM in `docs/api/CRM.md`.

## Demo eseguibile con interfaccia

- Eseguibili con doppio clic per Windows, macOS (Apple Silicon e Intel) e Linux: contengono server, interfaccia e database demo, senza installare nulla. La CI li costruisce e li prova su ogni sistema (avvio, accesso, cruscotto).
- Script di riserva `avvia.bat`, `avvia.command`, `avvia.sh` per chi ha Node 26.15 o successivo.
- README in italiano con i passaggi per superare gli avvisi di macOS e di Windows.
