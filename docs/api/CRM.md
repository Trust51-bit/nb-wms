# Guida di integrazione CRM ↔ NB WMS (M1)

Per chi sviluppa il lato CRM. Il CRM **non apre mai il file SQLite** del WMS: parla solo con l'API REST (`/api/v1`) e riceve gli avvisi di cambio giacenza come webhook firmati. Tutte le risposte sono JSON.

- Specifica OpenAPI 3.1 (pubblica, senza token): `GET /api/v1/openapi.json`
- Indirizzo predefinito del server: `http://127.0.0.1:8420` (solo HTTP in M1; HTTPS arriva più avanti)
- Ogni richiesta (tranne l'OpenAPI) richiede l'header `Authorization: Bearer <token>`.

## 1. Creare il token

Sul computer dove gira il WMS:

```bash
nbwms token crea --nome crm --ambiti wms:read,wms:anagrafiche
# solo se il CRM crea riserve, aggiungere wms:stock:
nbwms token crea --nome crm --ambiti wms:read,wms:anagrafiche,wms:stock
# facoltativo: scadenza (valido fino a fine giornata UTC, deve essere nel futuro)
nbwms token crea --nome crm --ambiti wms:read,wms:anagrafiche --scade 2027-12-31
```

- Il token (`nbw_...`) è **mostrato una sola volta**: copiarlo subito in un gestore di segreti. Nel database è salvato solo il suo hash.
- `nbwms token elenco` mostra id, nome, ambiti, scadenza e stato (mai il token).
- `nbwms token revoca <id>` lo revoca: da quel momento risponde `401 NON_AUTENTICATO`.
- Mai committare token o segreti nel repository del CRM.

| Ambito | Serve per |
|---|---|
| `wms:read` | tutte le letture (giacenze, disponibilità, movimenti, ubicazioni, riserve) |
| `wms:anagrafiche` | invio delle anagrafiche (`PUT /anagrafiche/...`) |
| `wms:stock` | comandi `reserve` e `release-reservation`, ma anche `move-stock`, `block-stock` e `release-stock` (spostamenti, blocchi e sblocchi di merce): non darlo al CRM se deve solo gestire le riserve |
| `wms:admin` | comandi sulle ubicazioni, `adjust-authorized` e `reverse-movement` (di norma non serve al CRM) |

Un ambito non ne implica un altro. Senza l'ambito necessario la risposta è `403 NON_AUTORIZZATO`.

## 2. Inviare le anagrafiche

`PUT /api/v1/anagrafiche/{tipo}/{id}` — `{id}` è l'**id del CRM** (intero positivo); il corpo è direttamente l'oggetto `dati`. Se l'id non esiste viene creato, altrimenti si aggiorna. Lo schema non è parziale: i campi obbligatori vanno inviati **a ogni PUT**, anche in aggiornamento (sedi: `nome`, `tipo`; articoli: `codice`, `descrizione`; ordini: anche `righe`, ecc.; vedi gli elenchi sotto). I campi facoltativi omessi restano com'erano; inviati con `null` (dove ammesso) vengono azzerati. Risposta: `{"ok":true,"dati":{"creato":true}}` (`false` se era un aggiornamento). Non esistono cancellazioni: si disattiva (`attivo: 0`, stato `annullato`/`disattivato`).

### Ordine di invio

`sedi` → `fornitori` → `corrieri` → `clienti` → `articoli` → `ordini-clienti` / `ordini-fornitori`.

Un riferimento a un'anagrafica non ancora inviata dà `409 RIFERIMENTO_MANCANTE`, con in `campi` il nome del campo (es. `id_cliente`, `righe.0.id_articolo`): inviare prima l'anagrafica mancante e riprovare.

### Regole generali

- Gli schemi sono **rigidi**: una chiave sconosciuta è rifiutata con `400 ERRORE_VALIDAZIONE` (campo `dati`, messaggio `Chiave non riconosciuta: "x"`).
- Codici (codice articolo, EAN, codice corriere, codice ordine, partita IVA, codice fiscale) sono normalizzati in maiuscolo, senza spazi ai bordi e in forma Unicode NFC (C-27): `é` composto e `e`+accento combinato sono lo stesso codice. Descrizioni e nomi restano come inviati (spazi ai bordi tolti, NFC).
- Limiti di lunghezza: codici 64 caratteri, nomi 200, descrizioni e indirizzi 500, note e motivi 1000. Il carattere nullo (`\u0000`) e i surrogati spaiati sono rifiutati; nei codici anche i caratteri invisibili (larghezza zero, override della direzione del testo).
- Date (`data_ordine`, `data_promessa`, `arrivo_promesso`): `AAAA-MM-GG` oppure data e ora ISO 8601 con fuso (`2026-05-01T10:20:30Z`), su un giorno realmente esistente. `email` con formato valido. `aliquota_iva` tra 0 e 100; pesi, misure, costi e prezzi non negativi (massimo 1.000.000.000). Quantità delle righe: > 0, al massimo 1.000.000.000, al massimo 3 decimali. Un ordine accetta al massimo 1000 righe e **gli `id` delle righe devono essere distinti nello stesso corpo** (altrimenti `400`).
- Gli `id` nel percorso devono essere interi canonici (`^[1-9][0-9]{0,15}$`): `1e3`, `0x10`, `+5`, `007`, `1.0`, con spazi → `400`.
- Articoli: il WMS crea sempre l'estensione magazzino. `gestione` (`seriale` | `quantita`) si ricava da `serializzato` (1 = seriale) se non è indicata; se sono incoerenti → `400` su `wms.gestione`. **La gestione non si può cambiare finché esistono giacenze o esemplari** (`400` su `wms.gestione`).
- Righe degli ordini: sostituite in blocco (quelle non inviate sono eliminate). Se una riga rimossa o ridotta copre una riserva attiva dell'articolo su quell'ordine → `422 RIGHE_IN_USO` (`details.righe` = id righe coinvolte); anche una riga già usata da documenti di ingresso non si può togliere.
- `Idempotency-Key` è **facoltativo** su questo endpoint. Senza header ogni PUT viene applicato (il PUT per id è già idempotente per natura: rinviare gli stessi dati non cambia nulla). Con l'header, un nuovo invio con la stessa chiave (1–200 caratteri) **rilegge la risposta della prima volta** senza riapplicare; la stessa chiave con dati diversi dà `409 CHIAVE_IDEMPOTENZA_RIUSATA`. Le chiavi sono globali, non per token: due client che usano la stessa chiave si scontrano (vedi T-08 in `docs/DECISIONS.md`).
- Gli upsert non generano avvisi webhook (non muovono giacenza) e sono tracciati nel registro di audit.

### Esempi (variabili: `H="Authorization: Bearer $TOKEN"`, `U=http://127.0.0.1:8420`)

**sedi** — `nome`, `tipo` (`centrale`|`locale`), `indirizzo?`

```bash
curl -X PUT "$U/api/v1/anagrafiche/sedi/1" -H "$H" -H 'Content-Type: application/json' \
  -d '{"nome":"Sede centrale","tipo":"centrale","indirizzo":"Via Roma 1, Milano"}'
```

**fornitori** — `ragione_sociale`, `partita_iva?`, `telefono?`, `email?`, `referente?`, `attivo?` (0|1)

```bash
curl -X PUT "$U/api/v1/anagrafiche/fornitori/10" -H "$H" -H 'Content-Type: application/json' \
  -d '{"ragione_sociale":"Ingram Micro Srl","partita_iva":"12345678901","email":"ordini@example.it"}'
```

**corrieri** — `codice`, `nome`, `url_tracking?`, `attivo?`

```bash
curl -X PUT "$U/api/v1/anagrafiche/corrieri/3" -H "$H" -H 'Content-Type: application/json' \
  -d '{"codice":"brt","nome":"BRT","url_tracking":"https://track.example/{tracking}"}'
```

**clienti** — `tipo` (`privato`|`azienda`), `ragione_sociale`, `nome?`, `cognome?`, `telefono?`, `email?`, `indirizzo?`, `cap?` (5 caratteri), `citta?`, `provincia?` (2 caratteri), `partita_iva?`, `codice_fiscale?`, `stato?` (`da_validare`|`da_completare`|`attivo`|`disattivato`)

```bash
curl -X PUT "$U/api/v1/anagrafiche/clienti/100" -H "$H" -H 'Content-Type: application/json' \
  -d '{"tipo":"azienda","ragione_sociale":"Rossi Informatica Srl","partita_iva":"01234567890","cap":"20100","citta":"Milano","provincia":"MI","stato":"attivo"}'
```

**articoli** — `codice`, `descrizione`, `tipo?` (`finito`|`componente`|`semilavorato`|`configurabile`|`servizio`|`canone`|`noleggio`), `categoria?`, `costo?`, `aliquota_iva?`, `id_fornitore_preferito?`, `ean?`, `serializzato?` (0|1), `attivo?` (0|1) e l'oggetto facoltativo `wms`: `gestione?` (`seriale`|`quantita`), `richiede_controllo?`, `brand_interno?`, `unita_misura?`, `peso_kg?`, `lunghezza_cm?`, `larghezza_cm?`, `altezza_cm?`, `id_ubicazione_pref?`

```bash
curl -X PUT "$U/api/v1/anagrafiche/articoli/500" -H "$H" -H 'Content-Type: application/json' \
  -d '{"codice":"nb-lap-15","descrizione":"Notebook 15\"","tipo":"finito","costo":420.5,"aliquota_iva":22,"id_fornitore_preferito":10,"ean":"8001234567890","serializzato":1,"wms":{"richiede_controllo":1,"peso_kg":1.8}}'
```

**ordini-clienti** — `codice`, `id_cliente`, `id_sede_lavoro`, `id_preventivo?`, `stato?` (`confermato`|`in_approvvigionamento`|`in_assemblaggio`|`pronto`|`spedito`|`consegnato`|`annullato`), `data_ordine?`, `data_promessa?`, `righe[]` con `id`, `descrizione`, `quantita` (>0), `id_articolo?`, `tipo_riga?`

```bash
curl -X PUT "$U/api/v1/anagrafiche/ordini-clienti/2000" -H "$H" -H 'Content-Type: application/json' \
  -d '{"codice":"oc-2026-0042","id_cliente":100,"id_sede_lavoro":1,"stato":"confermato","righe":[{"id":9001,"id_articolo":500,"descrizione":"Notebook 15\"","quantita":2}]}'
```

**ordini-fornitori** — `codice`, `id_fornitore`, `id_sede_consegna`, `id_ordine?`, `id_utente?`, `stato?` (`bozza`|`inviato`|`confermato`|`ricezione_parziale`|`ricevuto`|`annullato`), `arrivo_promesso?`, `righe[]` con `id`, `id_articolo`, `quantita` (>0), `prezzo_acquisto?`

```bash
curl -X PUT "$U/api/v1/anagrafiche/ordini-fornitori/3000" -H "$H" -H 'Content-Type: application/json' \
  -d '{"codice":"of-2026-0007","id_fornitore":10,"id_sede_consegna":1,"stato":"inviato","righe":[{"id":7001,"id_articolo":500,"quantita":10,"prezzo_acquisto":420.5}]}'
```

(L'id di una riga è globale: non riusare lo stesso id riga su un altro ordine.)

## 3. Leggere le giacenze (`wms:read`)

Risposta: `{"ok":true,"dati":[...]}`. Parametri di query sconosciuti o non validi → `400`; gli id e i limiti in query sono interi canonici (`1e3`, `0x10`, `007` → `400`). Le liste sono ordinate per id, così la paginazione è stabile.

```bash
# giacenze non nulle per articolo/sede (filtri: id_articolo, id_sede, id_ubicazione, stato; limite, cursore)
curl "$U/api/v1/giacenze?id_articolo=500&id_sede=1" -H "$H"
# disponibilità per (articolo, sede): fisica, in_controllo, bloccata, disponibile, riservata, libera
curl "$U/api/v1/disponibilita?id_sede=1&limite=500" -H "$H"
# registro movimenti, a pagine: limite (1–500, predefinito 100) e dopo_id (ultimo id_movimento già visto)
curl "$U/api/v1/movimenti?id_articolo=500&limite=100&dopo_id=0" -H "$H"
# ubicazioni (filtri id_sede, tipo, attiva=0|1; limite, dopo_id) e scheda con i saldi
curl "$U/api/v1/ubicazioni?id_sede=1" -H "$H"
curl "$U/api/v1/ubicazioni/12" -H "$H"
# riserve (filtri id_articolo, id_sede, id_ordine_cliente, stato=attiva|rilasciata|consumata; limite, dopo_id)
curl "$U/api/v1/riserve?id_ordine_cliente=2000&stato=attiva" -H "$H"
```

Per scorrere i movimenti: richiedere con `dopo_id=0`, poi ripetere con `dopo_id` = l'ultimo `id_movimento` ricevuto, finché la lista è più corta di `limite`. 

`giacenze` e `disponibilita` sono paginate **a cursore (keyset)**: `limite` (1–1000, predefinito 500) e `cursore`. La risposta contiene `cursore_successivo` (stringa, oppure `null` se non ci sono altre righe): per la pagina seguente ripetere la stessa richiesta con `cursore=<cursore_successivo>`. Per `giacenze` il cursore identifica (articolo, ubicazione, stato) e le righe sono ordinate per quella terna; per `disponibilita` identifica (articolo, sede) e l'ordine è per `id_articolo`, poi `id_sede`. Un cursore malformato → `400`. Esempio:

```bash
curl "$U/api/v1/disponibilita?limite=500" -H "$H"                       # → {"ok":true,"dati":[...],"cursore_successivo":"500.1"}
curl "$U/api/v1/disponibilita?limite=500&cursore=500.1" -H "$H"        # finché cursore_successivo è null
```

### Letture aggiuntive per l'interfaccia (`wms:read`)

`movimenti` accetta anche `causale` (INBOUND, OUTBOUND, TRANSFER, STOCK_BLOCK, STOCK_RELEASE, ADJUSTMENT_IN, ADJUSTMENT_OUT) e `dal`/`al` (AAAA-MM-GG o data e ora ISO, estremi inclusi); `movimenti` accetta anche `ordine=asc|desc` (predefinito `asc`; con `desc` i più recenti vengono per primi e `dopo_id` indica «id minore di»: per la pagina seguente usare l'ultimo `id_movimento` ricevuto). Le righe di `movimenti` (e `ultimi_movimenti` del cruscotto) includono `articolo_codice`, `articolo_descrizione`, `ubicazione_da_codice`, `ubicazione_a_codice` e `sede_nome`; quelle di `giacenze` e `disponibilita` `articolo_codice`, `articolo_descrizione`, `articolo_serializzato` e `sede_nome`; `riserve_scoperte` ha `sede_nome`; le righe di `ubicazioni` includono `sede_nome` e `articoli_in_giacenza` (numero di articoli con saldo diverso da zero); quelle di `riserve` `articolo_codice`, `articolo_descrizione`, `sede_nome` e `ordine_codice` (`null` se la riserva non è legata a un ordine). `giacenze` accetta `cerca` (codice o descrizione dell'articolo, senza distinzione di maiuscole per le lettere ASCII).

Le liste nuove rispondono `{"ok":true,"dati":{"elementi":[...],"prossimo":"<cursore>|null"}}`: `limite` (1–500, predefinito **50**) e `dopo` (il `prossimo` della pagina precedente; opaco).

| Percorso | Contenuto |
|---|---|
| `GET /api/v1/cruscotto` | contatori della home, ultimi 10 movimenti, le 20 riserve scoperte peggiori (`libera` più negativa prima), `riserve_scoperte_totale` e `crm_collegato` (webhook CRM configurato) |
| `GET /api/v1/anagrafiche/{sedi,articoli,clienti,fornitori}` | elenchi; `cerca` (non per sedi) |
| `GET /api/v1/anagrafiche/ordini?stato=&cerca=` e `/ordini/{id}` | ordini cliente; il dettaglio include le righe con codice e descrizione dell'articolo |
| `GET /api/v1/anomalie?stato=aperta\|chiusa&tipo=` | anomalie, con `tipo_descrizione` (testo del tipo) e `sede_nome` |
| `GET /api/v1/unita?id_articolo=&id_ubicazione=&stato=` | esemplari a seriale presenti di un articolo (`id_articolo` obbligatorio) |
| `GET /api/v1/sistema` | versione, avvio, coda CRM; `database.percorso` solo per amministratore o `wms:admin` |
| `GET /api/v1/token`, `POST /api/v1/token`, `POST /api/v1/token/{id}/revoca` | gestione token (`wms:admin`), stesse regole di `nbwms token`; `POST` accetta `{nome, ambiti, scade_il?}` (data AAAA-MM-GG) e mostra il token una sola volta |

`disponibile` = quantità fisica in stato disponibile; `libera` = `disponibile` − `riservata` (può risultare negativa, vedi C-29 in DECISIONS: una riserva può restare "scoperta" se la merce viene bloccata o rettificata dopo; il magazzino riceve un'anomalia `RISERVA_SCOPERTA`).

## 4. Comandi (solo se il CRM crea riserve)

`POST /api/v1/comandi/{nome}` con `Idempotency-Key` **obbligatorio** (1–200 caratteri; mancante o non valido → `400`). Il corpo è l'input del comando. La stessa chiave con lo stesso corpo restituisce la stessa risposta senza rifare l'operazione; con corpo diverso → `409 CHIAVE_IDEMPOTENZA_RIUSATA`. Conviene una chiave che identifichi l'operazione del CRM (es. `crm-riserva-ordine-2000-riga-9001`).

```bash
curl -X POST "$U/api/v1/comandi/reserve" -H "$H" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: crm-riserva-oc-2000-9001' \
  -d '{"id_articolo":500,"id_sede":1,"quantita":2,"id_ordine_cliente":2000}'

curl -X POST "$U/api/v1/comandi/release-reservation" -H "$H" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: crm-rilascio-riserva-77' \
  -d '{"id_riserva":77,"motivo":"ordine annullato"}'
```

`reserve` richiede `wms:stock`; la `quantita` è > 0, al massimo 1.000.000.000 e con al massimo 3 decimali (altrimenti `400`); `rif_tipo` e `rif_id` vanno indicati insieme; una sede inesistente dà `409 RIFERIMENTO_MANCANTE`; rifiuta (`422 RISERVA_OLTRE_DISPONIBILE`) se la quantità supera la `libera`, e rifiuta (`400 ERRORE_VALIDAZIONE`, campo `id_ordine_cliente`) un ordine già in stato `annullato`. **Annullare un ordine non rilascia le sue riserve**: il CRM deve chiamare `release-reservation` per ciascuna riserva dell'ordine (si trovano con `GET /api/v1/riserve?id_ordine_cliente=...&stato=attiva`). Per un articolo serializzato la quantità deve essere intera. Gli altri comandi (spostamenti, blocchi, rettifiche, storni, ubicazioni) sono per il magazzino: l'elenco completo è nell'OpenAPI.

## 5. Ricevere gli avvisi (webhook)

Ad ogni variazione di giacenza di un (articolo, sede) il WMS invia un `POST` all'indirizzo `NBWMS_CRM_WEBHOOK_URL`.

**Intestazioni**

| Header | Valore |
|---|---|
| `Content-Type` | `application/json` |
| `X-NBWMS-Evento` | id dell'evento (intero, stesso di `id` nel corpo) |
| `X-NBWMS-Timestamp` | secondi Unix al momento dell'invio |
| `X-NBWMS-Firma` | `sha256=<hex>` = HMAC-SHA256, chiave = segreto condiviso, messaggio = `"<timestamp>.<corpo grezzo>"` |

**Corpo**

```json
{
  "id": 1234,
  "sequenza": 1234,
  "tipo": "stock.cambiato",
  "creato_il": "2026-12-09T10:15:30.000Z",
  "dati": {
    "id_articolo": 500, "id_sede": 1,
    "fisica": 12, "in_controllo": 0, "bloccata": 1,
    "disponibile": 11, "riservata": 2, "libera": 9,
    "aggiornato_il": "2026-12-09T10:15:30.000Z"
  }
}
```

È sempre uno **snapshot completo** di quell'articolo in quella sede, non una differenza.

**Sequenza e accorpamento.** `sequenza` è l'id dell'evento: cresce sempre, ma **non è priva di buchi**. Prima di ogni invio il WMS scarta (stato `scartato`) gli snapshot `stock.cambiato` più vecchi dello stesso (articolo, sede) quando ne esiste uno più recente da inviare: al CRM arriva solo l'ultimo. Quindi vedrà salti di `sequenza`, ed è normale; non servono gli eventi intermedi.

**Cosa deve fare il ricevente**

1. Verificare la firma sui **byte grezzi** del corpo (non su un JSON riserializzato), con confronto a tempo costante.
2. Scartare richieste con `X-NBWMS-Timestamp` più vecchio di 5 minuti (anti-replay).
3. Deduplicare su `X-NBWMS-Evento` / `id`: la consegna è *almeno una volta*, un evento può arrivare due volte.
4. Per ogni (`id_articolo`, `id_sede`) tenere il valore con `sequenza` più alta (difesa in profondità: il WMS già rispetta l'ordine, ma un evento in volo può essere consegnato due volte).
5. Rispondere **2xx entro il timeout** (predefinito 10 s). Qualsiasi altra risposta (anche 3xx: i redirect non vengono seguiti), errore di rete o timeout è un fallimento e l'evento sarà ritentato. Fare il lavoro lento dopo aver risposto.

**Ritentativi**: dopo il fallimento n il WMS aspetta 10 s, 60 s, 5 min, 30 min, poi 1 ora (ripetuta). Gli eventi si inviano **in ordine di id** e uno che fallisce **ferma la coda** (anche fra un giro e l'altro): nessun evento successivo parte finché quello in attesa di ritentativo non è consegnato, abbandonato o sostituito da uno snapshot più recente. Quando ci sono molti eventi arretrati il WMS li invia a blocchi di 100 senza pause, finché la coda è vuota. Le 24 ore si contano dal **primo tentativo fallito** (non dalla creazione): un evento rimasto in coda mentre il webhook non era configurato o raggiungibile riceve comunque tentativi veri. Se per oltre **24 ore** i tentativi continuano a fallire l'evento è abbandonato (stato `errore`) e il magazzino riceve l'anomalia `AVVISO_CRM_NON_CONSEGNATO`: al massimo **una per ciclo di invio**, che riassume quanti eventi sono stati abbandonati e l'intervallo di id. Poiché la coda è rigorosamente in ordine, durante un'interruzione viene ritentato **solo l'evento in testa**: gli eventi dietro di lui non hanno ancora alcun tentativo fallito, e le loro 24 ore cominciano solo quando arrivano in testa. Una caduta lunga del CRM abbandona quindi **un evento alla volta, circa ogni 24 ore** (un'anomalia ciascuno, che riporta l'id dell'evento); gli altri restano in coda e, se il CRM torna prima del loro turno, partono in ordine. Se arriva un nuovo snapshot per lo stesso articolo e la stessa sede, quello in testa è sostituito (`scartato`) ma il nuovo evento **eredita** il primo fallimento e il numero di tentativi del più vecchio: le 24 ore misurano da quanto tempo il CRM non è raggiungibile per quella coppia, non la vita di un singolo evento. Se il CRM resta irraggiungibile per oltre 24 ore l'anomalia `AVVISO_CRM_NON_CONSEGNATO` si apre anche se il magazzino continua a produrre snapshot nuovi della stessa coppia. La coda non cresce senza limite: gli snapshot superati sono scartati, quindi resta al più un evento per articolo e sede. Gli eventi `inviato` e `scartato` più vecchi di 30 giorni sono cancellati dal job notturno (gli `errore` restano). In caso di abbandono il CRM si riallinea leggendo `GET /api/v1/disponibilita`. Per sicurezza conviene una lettura periodica di riconciliazione.

**Esempio Node (senza dipendenze)**

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const SECRET = process.env.NBWMS_CRM_WEBHOOK_SECRET; // mai nel codice
const MAX_AGE_S = 300;
const seen = new Set();              // in produzione: tabella con UNIQUE sull'id evento
const latest = new Map();            // "articolo:sede" -> { sequenza, dati }

function isValid(rawBody, timestamp, signatureHeader) {
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > MAX_AGE_S) return false;
  const expected = 'sha256=' + createHmac('sha256', SECRET)
    .update(`${timestamp}.`).update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(signatureHeader ?? '');
  return a.length === b.length && timingSafeEqual(a, b);
}

createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    if (!isValid(raw, req.headers['x-nbwms-timestamp'], req.headers['x-nbwms-firma'])) {
      res.writeHead(401).end();
      return;
    }
    const evento = JSON.parse(raw.toString('utf8'));
    if (!seen.has(evento.id)) {
      seen.add(evento.id);
      const key = `${evento.dati.id_articolo}:${evento.dati.id_sede}`;
      if (evento.sequenza > (latest.get(key)?.sequenza ?? 0)) {
        latest.set(key, { sequenza: evento.sequenza, dati: evento.dati });
      }
    }
    res.writeHead(204).end(); // 2xx subito
  });
}).listen(9000);
```

## 6. Errori e codici HTTP

Ogni errore ha la stessa forma:

```json
{ "ok": false, "errore": { "codice": "SALDO_INSUFFICIENTE", "messaggio": "…in italiano…", "campi": { "quantita": "…" } } }
```

`campi` è presente per errori di validazione (nome campo → messaggio). Tutti gli errori, anche quelli del framework (URL malformato, 405, 413, 415, 431), hanno questa forma. L'ambito del token è controllato **prima** della validazione: senza ambito si riceve `403`, mai un `400` che descrive lo schema.

| HTTP | Codici | Significato |
|---|---|---|
| 400 | `ERRORE_VALIDAZIONE` | dati o parametri non validi, JSON malformato, URL malformato, chiave di idempotenza mancante |
| 413 | `ERRORE_VALIDAZIONE` | corpo della richiesta oltre 5 MB |
| 415 | `ERRORE_VALIDAZIONE` | tipo di contenuto non supportato (usare `application/json`) |
| 401 | `NON_AUTENTICATO` | token mancante, sconosciuto, revocato o scaduto |
| 403 | `NON_AUTORIZZATO` | ambito mancante, oppure header `Origin` non ammesso |
| 404 | `NON_TROVATO` | risorsa, tipo di anagrafica o comando inesistente |
| 405 | `ERRORE_VALIDAZIONE` | metodo non ammesso su un percorso esistente (header `Allow`) |
| 431 | `ERRORE_VALIDAZIONE` | intestazioni della richiesta troppo grandi |
| 409 | `RIFERIMENTO_MANCANTE`, `CHIAVE_IDEMPOTENZA_RIUSATA`, `CONFLITTO_VERSIONE` | anagrafica collegata non ancora inviata; chiave già usata con dati diversi; versione dell'esemplare cambiata |
| 422 | `SALDO_INSUFFICIENTE`, `RISERVA_OLTRE_DISPONIBILE`, `RISERVA_NON_ATTIVA`, `UBICAZIONE_BLOCCATA`, `UBICAZIONE_NON_ATTIVA`, `TRANSIZIONE_NON_AMMESSA`, `ESEMPLARE_RICHIESTO`, `ESEMPLARE_NON_TROVATO`, `GIA_STORNATO`, `STORNO_DI_STORNO`, `RIGHE_IN_USO`, `IMPORT_NON_VALIDO` | regola di magazzino violata: non va ritentata senza cambiare i dati |
| 503 | `DATABASE_OCCUPATO` | il database è bloccato da un altro processo: ritentare dopo qualche istante con la stessa `Idempotency-Key` |
| 500 | `ERRORE_INTERNO` | errore del server (i dettagli sono solo nel suo registro): ritentare con la stessa `Idempotency-Key` |

## 7. Configurazione del server (variabili d'ambiente)

Il server legge un file JSON facoltativo (`--config file.json`); le variabili sotto lo sovrascrivono. Valori errati fermano l'avvio con un messaggio in italiano (che non riporta mai i segreti).

| Variabile | Predefinito | Significato |
|---|---|---|
| `NBWMS_HOST` | `127.0.0.1` | indirizzo di ascolto |
| `NBWMS_PORT` | `8420` | porta |
| `NBWMS_DB` | `./data/nbwms.sqlite` | file del database. Il percorso predefinito è **relativo alla cartella da cui si lancia il programma**: `nbwms serve` ne stampa sempre il percorso assoluto (`Database: ...`); per un'installazione stabile indicare un percorso assoluto. Solo `nbwms serve` crea un database nuovo; i comandi `token` e `verifica-saldi` su un database mancante si fermano indicando il percorso. `:memory:` e gli indirizzi `file:` sono rifiutati |
| `NBWMS_ALLOWED_ORIGINS` | nessuno | origini ammesse per i browser; una richiesta con `Origin` non ammesso → `403` (le chiamate server-a-server non hanno `Origin`) |
| `NBWMS_CRM_WEBHOOK_URL` | non impostato | indirizzo del CRM per gli avvisi; senza, nessun avviso parte |
| `NBWMS_CRM_WEBHOOK_SECRET` | — | segreto per la firma; **obbligatorio** se c'è l'URL (altrimenti il server non parte) |
| `NBWMS_CRM_TIMEOUT_MS` | `10000` | tempo massimo di attesa della risposta del CRM |
| `NBWMS_RECONCILE_AT` | `02:30` | ora locale della verifica notturna dei saldi |

Controlli rigorosi: l'URL del CRM e le origini devono essere `http` o `https`; la porta un intero da 1 a 65535 (nel file JSON un numero, non una stringa o un booleano); `crm` un oggetto; le chiavi sconosciute sono rifiutate; un file con BOM UTF-8 è accettato.

Avvio: `nbwms serve` (i messaggi per le persone vanno su stdout, il registro JSON su stderr; l'errore di avvio, per esempio porta occupata o database illeggibile, è in italiano con la porta o il percorso). Arresto: `SIGINT`, `SIGTERM` e `SIGHUP` fermano il server in modo ordinato; se dopo 10 secondi ci sono ancora connessioni aperte vengono chiuse, e un secondo segnale forza l'uscita. Se il file del database viene cancellato o sostituito mentre il server gira, le richieste ricevono `503` e il server si ferma con un messaggio in italiano e uscita non zero. Verifica manuale dei saldi: `nbwms verifica-saldi`. Il segreto e i token vanno nell'ambiente o in un file fuori dal repository, mai nel codice.

## 8. Limiti noti di M1

Nessun limite di richieste al secondo; nessun CORS per i browser (solo il controllo `Origin`); solo HTTP; nessun accesso di persone (login) fino a M2.
