const { chromium } = require('playwright');
// Simulazione delle risposte della demo CRM su recapiti condivisi, CF duplicato e storico (T-19).
// Uso: SQLJS=/percorso/sql-asm-memory-growth.js node docs/correzioni/recapiti/test-recapiti.cjs
// (sql.js 1.12.0 servito in locale: la rete esterna è bloccata durante il test).
const path = require('node:path');
const HTML = path.resolve(__dirname, '../../riferimenti/NB_Computers_CRM_Demo.html');
const SQLJS = process.env.SQLJS;
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext(); const page = await ctx.newPage();
  await ctx.route('**/*', (r) => { const u = r.request().url();
    if (u.startsWith('file://')) return r.continue();
    if (u.includes('sql-asm-memory-growth.js')) return r.fulfill({ path: SQLJS, contentType: 'application/javascript' });
    return r.abort(); });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto('file://' + HTML);
  await page.waitForFunction(() => window.NB && window.NB.api && window.NB.demo, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const out = await page.evaluate(async () => {
    const log = []; const ids = {};
    const api = async (passo, m, u, c) => { try { const r = await NB.api(m, u, c); log.push([passo, 'OK', JSON.stringify(r).slice(0, 300)]); return r; }
      catch (e) { log.push([passo, `${e.stato} ${e.codice}`, e.errore + (e.campo ? ` [campo: ${e.campo}]` : '') + (e.dati ? ' ' + JSON.stringify(e.dati).slice(0, 250) : '')]); return null; } };
    const login = (email) => api('login ' + email, 'POST', '/api/login', { email, password: 'nb2026' });
    const base = { tipo: 'privato', nome: 'Mario', cognome: 'Rossi', indirizzo: 'Via dei Servi 15', cap: '50122', citta: 'Firenze', provincia: 'FI', canale: 'visita' };


    await login('amministrazione@nbcomputers.it');
    const b2 = { tipo: 'privato', nome: 'Giulia', cognome: 'Verdi', indirizzo: 'Via Roma 3', cap: '50100', citta: 'Firenze', provincia: 'FI', canale: 'telefono' };
    await api('A Giulia Verdi con il telefono di Mario Rossi (Pistoia)', 'POST', '/api/clienti', { ...b2, telefono: '333 456 7890' });
    await api('B stesso numero scritto diverso (+39 3334567890)', 'POST', '/api/clienti', { ...b2, telefono: '+39 3334567890' });
    const g = await api('C operatore conferma "non è la stessa persona"', 'POST', '/api/clienti', { cliente: { ...b2, telefono: '333 456 7890' }, forza_duplicato: true });
    await api('D ricerca duplicati per quel telefono', 'GET', '/api/clienti/duplicati?telefono=3334567890');
    const l = await api('E altro cliente (Luca Neri) senza telefono', 'POST', '/api/clienti', { ...b2, nome: 'Luca', cognome: 'Neri', telefono: '320 555 0000' });
    await api('F modifica Luca Neri mettendo il telefono di Mario Rossi', 'PUT', `/api/clienti/${l.id_cliente}`, { ...b2, nome: 'Luca', cognome: 'Neri', telefono: '333 456 7890' });
    await api('G terza persona, stesso telefono, conferma forzata', 'POST', '/api/clienti', { cliente: { ...b2, nome: 'Anna', cognome: 'Gialli', telefono: '333 456 7890' }, forza_duplicato: true });
    await api('H ricerca duplicati dopo', 'GET', '/api/clienti/duplicati?telefono=3334567890');

    await api('I modifica Luca Neri con lo stesso telefono, conferma «persone diverse»', 'PUT', `/api/clienti/${l.id_cliente}`, { ...b2, nome: 'Luca', cognome: 'Neri', telefono: '333 456 7890', forza_duplicato: true });
    const sl = await NB.api('GET', `/api/clienti/${l.id_cliente}`);
    log.push(['   (nota) storico Luca Neri: ' + JSON.stringify((sl.storico || sl.attivita || []).slice(0, 3).map(x => x.azione + ': ' + x.descrizione)), '', '']);
    await api('J modifica solo l\'indirizzo di Giulia Verdi (telefono condiviso invariato)', 'PUT', `/api/clienti/${g.id_cliente}`, { ...b2, telefono: '333 456 7890', indirizzo: 'Via Roma 5' });
    await api('K modifica con email già usata da Mario Rossi (Pistoia)', 'PUT', `/api/clienti/${g.id_cliente}`, { ...b2, telefono: '333 456 7890', email: 'mario.rossi@example.it' });
    await api('L forza_duplicato come stringa "true" (non accettato come conferma)', 'PUT', `/api/clienti/${g.id_cliente}`, { ...b2, telefono: '333 456 7890', email: 'mario.rossi@example.it', forza_duplicato: 'true' });
    await api('M CF su Mario Rossi (Pistoia), nessun altro cliente lo ha', 'PUT', '/api/clienti/2', { tipo: 'privato', nome: 'Mario', cognome: 'Rossi', telefono: '333 456 7890', email: 'mario.rossi@example.it', indirizzo: 'Via Cavour 10', cap: '51100', citta: 'Pistoia', provincia: 'PT', codice_fiscale: 'RSSMRA75C12D612L' });
    const sg = await NB.api('GET', `/api/clienti/${g.id_cliente}`);
    log.push(['   (nota) storico Giulia Verdi: ' + JSON.stringify((sg.storico || sg.attivita || []).slice(0, 3).map(x => x.azione + ': ' + x.descrizione)), '', '']);
    return { log, ids };
  });
  for (const [a, s, t] of out.log) console.log(s === '' ? '\n' + a : `${a}\n   → ${s}: ${t}`);
  console.log('\nIDS', JSON.stringify(out.ids));
  await b.close();
})();
