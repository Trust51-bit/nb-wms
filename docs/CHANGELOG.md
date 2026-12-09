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
