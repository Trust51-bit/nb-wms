# NB WMS · demo

## 1. Cosa è

NB WMS è un gestionale di magazzino (giacenze, movimenti, ubicazioni, riserve, anomalie).
Questa è la **versione dimostrativa**: con un doppio clic parte un piccolo programma sul tuo computer,
con dati di esempio già pronti, e si apre l'interfaccia nel browser.

- Non serve installare nulla e non serve Internet.
- Il programma ascolta solo sul tuo computer (indirizzo `127.0.0.1`): nessun altro può collegarsi.
- Tutto resta in una cartella `nbwms-dati` accanto al programma.

## 2. Avvio rapido (doppio clic)

Nella cartella `eseguibili` ci sono quattro sottocartelle. Apri **quella del tuo computer** e fai doppio clic.

| Il tuo computer | Cartella | Cosa aprire |
|---|---|---|
| Windows (64 bit) | `NB-WMS-windows-x64` | `NB-WMS.exe` |
| Mac con chip Apple (M1, M2, M3, M4...) | `NB-WMS-macos-arm64` | `NB-WMS` oppure `Avvia NB-WMS.command` |
| Mac con processore Intel | `NB-WMS-macos-x64` | `NB-WMS` oppure `Avvia NB-WMS.command` |
| Linux (64 bit) | `NB-WMS-linux-x64` | `avvia.sh` (o `./NB-WMS` da terminale) |

Si apre una finestra nera con i messaggi del programma e, dopo qualche secondo, il browser sull'indirizzo
`http://127.0.0.1:8420` (se la porta è occupata ne usa un'altra, scritta nella finestra).
**Lascia la finestra aperta** finché usi NB WMS. Per chiudere premi `Ctrl+C` o chiudi la finestra.

Se compare un errore, la finestra resta aperta con il messaggio e la scritta "Premi Invio per chiudere".

### Quale cartella per il mio Mac

1. Clic sul menu Apple () in alto a sinistra, poi **Informazioni su questo Mac**.
2. Guarda la riga **Chip** o **Processore**:
   - **"Chip Apple M…"** (per esempio Apple M2): usa la cartella `NB-WMS-macos-arm64`.
   - **"Processore Intel…"**: usa la cartella `NB-WMS-macos-x64`.

Nota: sul Mac con chip Apple usa **sempre** la cartella `NB-WMS-macos-arm64`; su un Mac Intel usa sempre la cartella `NB-WMS-macos-x64`.
La versione `arm64` non funziona su un Mac Intel. La versione `x64` su un Mac Apple Silicon funziona solo se Rosetta è già installato
(Terminale: `softwareupdate --install-rosetta --agree-to-license`); altrimenti compare "Bad CPU type in executable".

Se il Mac dice che il file non si apre con il doppio clic, usa `Avvia NB-WMS.command` nella stessa cartella.
Se compare "permesso negato", apri il Terminale, scrivi `chmod +x ` (con lo spazio finale), trascina nella finestra i file
`NB-WMS` e `Avvia NB-WMS.command` e premi Invio.

## 3. Primo avvio su macOS

Il programma non ha una firma a pagamento di Apple, quindi alla prima apertura macOS mostra un avviso. Si supera **una volta sola**.

**Su macOS 15 (Sequoia) e successivi usa il Metodo B**: il clic destro → Apri non basta più per programmi non firmati.

**Metodo B (Impostazioni di Sistema, macOS 15 e successivi)**
1. Prova ad aprire il file con un doppio clic: compare l'avviso. Clicca **Fine** (o **OK**).
2. Apri **Impostazioni di Sistema → Privacy e sicurezza**.
3. Scorri fino alla sezione **Sicurezza**: vedrai "NB-WMS è stato bloccato…". Clicca **Apri comunque**.
4. Inserisci la password del Mac (o Touch ID) e conferma con **Apri**.

**Metodo A (clic destro, solo macOS 14 e precedenti)**
1. Clic destro (o Ctrl + clic) su `NB-WMS` o su `Avvia NB-WMS.command`.
2. Scegli **Apri**.
3. Nella finestra di avviso clicca di nuovo **Apri**.

Se hai scaricato la cartella da Internet e vedi "app danneggiata", apri il Terminale e scrivi
`xattr -cr ` (con lo spazio finale), trascina la cartella `eseguibili` nella finestra e premi Invio.

## 4. Primo avvio su Windows

1. Doppio clic su `NB-WMS.exe`.
2. Compare "Windows ha protetto il PC" (SmartScreen). Clicca **Ulteriori informazioni**.
3. Clicca **Esegui comunque**.
4. Se Windows Defender Firewall chiede di consentire l'accesso, puoi scegliere **Annulla**: il programma funziona lo stesso, perché usa solo il tuo computer.

Se hai estratto lo zip, assicurati di averlo **estratto** (clic destro → Estrai tutto) e di non eseguire il file dall'interno dello zip.

## 5. Utenti demo

La password è sempre `demo`.

| Utente | Ruolo | Cosa può fare |
|---|---|---|
| `admin` | amministratore | tutto, compresi storni e schermata Sistema con i token |
| `magazzino` | tecnico di magazzino | movimenti, blocchi, rettifiche, ubicazioni |
| `logistica` | logistica | riserve e consultazione |
| `consulta` | consultazione | solo lettura |

## 6. Cosa provare (giro di 10 passi)

1. Entra come `admin` / `demo`: vedi il **Cruscotto** con gli indicatori e gli ultimi movimenti.
2. In **Giacenze** cerca un articolo e filtra per sede o stato.
3. Da una riga di giacenza scegli **Sposta** e porta alcuni pezzi in un'altra ubicazione.
4. Sempre da una riga prova **Blocca** (serve un motivo) e poi **Rilascia**.
5. Fai una **Rettifica**: ti chiede motivo e conferma.
6. In **Disponibilità** controlla fisica, bloccata, riservata e libera: lo stock negativo è evidenziato.
7. In **Riserve** crea una **Nuova riserva** su un ordine; prova a chiedere più della quantità libera e leggi l'errore in italiano.
8. In **Movimenti** trovi tutto lo storico; come `admin` **storna** un movimento (merce sbagliata si annulla con un movimento contrario).
9. In **Ubicazioni** prova **Genera** (anteprima dei codici) e **Importa CSV** (anteprima degli errori riga per riga).
10. Guarda **Anomalie** e **Sistema**; poi esci, entra come `consulta` e verifica che le azioni di scrittura non compaiano. Prova anche il tema chiaro/scuro in alto.

## 7. Dove sono i dati e come ripartire da zero

I dati sono nella cartella **`nbwms-dati`**, accanto al programma (il percorso è scritto nella finestra all'avvio).
Se quella cartella non è scrivibile, il programma usa la cartella dati dell'utente (`%APPDATA%\NB-WMS` su Windows,
`~/Library/Application Support/NB-WMS` su Mac, `~/.local/share/nb-wms` su Linux).

Per **ripartire da zero**: chiudi NB WMS, cancella la cartella `nbwms-dati` e riavvia. Si ricrea con i dati di esempio.
Si può avviare una sola copia alla volta per cartella dati: un secondo avvio riapre quella già in esecuzione.

## 8. Piano B: gli script (serve Node.js 26.15 o successivo)

Se un eseguibile non parte, si possono usare le cartelle dei sorgenti con Node.js.
Scarica Node.js da <https://nodejs.org> (versione **26.15 o successiva**) e installalo. Poi, nella cartella principale del progetto (quella con questo README):

- **Windows:** doppio clic su `scripts\avvia.bat`
- **Mac:** doppio clic su `scripts/avvia.command` (anche questo mostra l'avviso di macOS: vedi la sezione 3)
- **Linux:** `./scripts/avvia.sh`

Al primo avvio installano le dipendenze (`npm ci`, serve Internet, qualche minuto) e costruiscono l'interfaccia se manca; poi avviano la demo.
Gli script controllano la versione di Node e, se è vecchia, spiegano cosa fare.
Nota: `avvia.sh` nella cartella `eseguibili/NB-WMS-linux-x64` è un'altra cosa: lancia semplicemente l'eseguibile accanto a sé.

## 9. Per sviluppatori

```bash
npm ci                                  # dipendenze (Node 26.15)
npm test                                # test unitari e di integrazione
npm run e2e                             # percorso end-to-end con Playwright (npx playwright install chromium)
node apps/server/bin/nbwms.mjs serve    # solo il server API (database da NBWMS_DB)
node apps/server/bin/nbwms.mjs demo     # la demo da sorgenti
npm -w @nbwms/web run build             # costruisce l'interfaccia (apps/web/dist)
npm -w @nbwms/desktop run build-sea     # costruisce l'eseguibile per il sistema corrente (apps/desktop/dist)
```

Documentazione dell'API: con il server in esecuzione, `http://127.0.0.1:8420/api/v1/openapi.json`;
integrazione con il CRM in `docs/api/CRM.md`; scelte di progetto in `docs/DECISIONS.md`.

## 10. Limiti noti

- Gli eseguibili **non sono firmati** con certificati a pagamento: macOS e Windows mostrano un avviso alla prima apertura (vedi sezioni 3 e 4). Su macOS è applicata una firma "ad hoc" che evita solo il messaggio "app danneggiata".
- Il Mac Intel ha un eseguibile proprio (`NB-WMS-macos-x64`); se non partisse, si usa il Piano B (sezione 8).
- I dati sono di esempio; non c'è invio reale di avvisi al CRM (restano in coda).
- Funzioni non ancora presenti: ricezione merce, prelievo, inventario, etichette, terminali portatili.
