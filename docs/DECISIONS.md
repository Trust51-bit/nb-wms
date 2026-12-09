# Registro decisioni · NB WMS

Gli agenti leggono questo file **prima di ogni milestone** e lo aggiornano dopo ogni risposta del committente. Una decisione `APERTA` con il campo "Blocca" compilato impedisce di chiudere quella milestone. Se la decisione non arriva in tempo, si lavora sul valore predefinito, purché sia facilmente modificabile, e lo si scrive qui.

Formato: `ID · Stato · Tema · Domanda / decisione · Predefinito · Blocca`

| ID | Stato | Tema | Domanda o decisione | Predefinito | Blocca |
|---|---|---|---|---|---|
| D-01 | APERTA | Forma dell'app desktop | Interfaccia nel browser predefinito (più leggera, Node SEA) oppure finestra propria (Electron, più pesante)? | Browser + Node SEA | M7 |
| D-02 | APERTA | Sedi | Il prototipo ha Centrale + 3 sedi; il committente parla di "3 magazzini di cui 1 centrale" e di negozi in altre sedi. Quante sedi con magazzino e quanti negozi senza magazzino? | 3 sedi con magazzino (1 centrale), configurabili | dati demo M7 |
| D-03 | APERTA | Confine con il CRM | Il WMS legge anagrafiche e ordini dal database del CRM (stesso DB) o tramite API o import? Gli ordini ai fornitori generati dal riordino si scrivono nel CRM o nel WMS? | Stesso database in produzione; tabelle minime proprie nell'edizione desktop | M1 |
| D-04 | APERTA | Schema di base | Serve `schema_crm_nb_computers.sql` (54 tabelle) per validare nomi e tipi e progettare la migrazione delle tabelle legacy. | Nomi ipotizzati in schema v3 | M8, e M1 per i nomi |
| D-05 | APERTA | Volumi reali | Disponibili dati reali (DDT/giorno, articoli, ordini)? | Ipotesi di CONTEXT §4 | — |
| D-06 | APERTA | Firma del codice | Il committente ha (o acquisterà) un Apple Developer ID e un certificato di firma per Windows? Senza firma il cliente vede blocchi e avvisi all'installazione. | Build non firmate con istruzioni di sblocco (solo test interni) | M7 |
| D-07 | APERTA | Data obiettivo | Entro quando serve la prima versione utilizzabile? L'inventario di fine 2026 è a pochi giorni: realisticamente il modulo inventario sarà pronto per la scadenza infrannuale o per fine 2027. | Milestone in ordine CONTEXT §15 | pianificazione |
| D-08 | APERTA | Arrivo da trasferimento | All'arrivo da un'altra sede, la merce passa da controllo completo come la merce nuova (C-03) o basta la verifica del numero di colli e dei seriali? | Controllo completo (C-03) | M4 |
| D-09 | APERTA | DDT in uscita | Tracciato, serie di numerazione, causali e dicitura: da validare con il consulente fiscale. Serve anche l'XML Peppol o basta il PDF? | PDF + XML facoltativo, serie unica per anno | M4 |
| D-10 | APERTA | Pacchetto preventivi | Contenuto e formato esatto del pacchetto per il commerciale esterno (colonne, prezzi netti o lordi, sconti, IVA, logo). I preventivi da dove arrivano: CRM o import? | xlsx + pdf, colonne come nel prototipo | M3 |
| D-11 | APERTA | Terminali | Marca e modello dei terminali (Zebra, Honeywell, smartphone)? Bastano le modalità tastiera e fotocamera? | HID tastiera + fotocamera | M5 |
| D-12 | APERTA | Stampanti etichette | Marche, modelli, linguaggi (ZPL, TSPL...) e formati delle etichette in uso. | ZPL 203 dpi 100×60 mm + PDF | M5 |
| D-13 | APERTA · REGOLA | Assemblaggio | Ogni modifica che tocca l'assemblaggio va concordata **prima**, con domande (C-09). Nessuna funzione di assemblaggio va implementata senza risposta. | Nessuna funzione di assemblaggio | ogni modifica |
| D-14 | APERTA | Ambiti degli agenti MCP | Quali operazioni possono fare gli agenti senza persona? Proposta: lettura, ricezione, prelievo, inventario (conta), etichette, export; **no** a rilascio merce, approvazione inventari, autorizzazioni; DDT solo con `confirm`. | Proposta in CONTEXT §10 | M6 |
| D-15 | APERTA | Scope CRM nel pacchetto desktop | L'installer per i clienti deve contenere solo il WMS o anche il resto del CRM (preventivi, trattative, centralino)? | Solo WMS + esportazione preventivi | M7 |
| D-16 | APERTA | Valorizzazione | Il cruscotto deve mostrare valori economici della merce (costo medio, ultimo costo) o solo quantità? | Solo quantità; valore se il costo è disponibile dal CRM | M6 |
| D-17 | APERTA | Offline sui terminali in LAN desktop | È accettabile installare un certificato sui terminali per usarli offline con l'edizione desktop? | Sì, con procedura guidata | M5 |

## Decisioni prese

| ID | Data | Decisione | Fonte |
|---|---|---|---|
| C-01…C-26 | 2026-12-09 | Vedi CONTEXT.md §2 | Risposte del committente |
| T-01 | 2026-12-09 | Modello dati v3 sostituisce la v2; stati come VARCHAR+CHECK, niente ENUM | Proposta tecnica |
| T-02 | 2026-12-09 | Database produzione: MySQL 8.4 LTS o MariaDB 10.11/11.4/11.8 LTS (10.6 e MySQL 8.0 sono a fine supporto nel 2026) | Verifica cicli di vita |
| T-03 | 2026-12-09 | MCP secondo la specifica 2026-07-28 (stateless) con SDK ufficiale | Verifica specifica |
