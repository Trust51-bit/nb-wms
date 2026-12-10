import type { Migration } from 'kysely/migration';
import * as m0001 from './0001_anagrafiche.js';
import * as m0002 from './0002_configurazione_spazi_articoli.js';
import * as m0003 from './0003_ingresso_lavoro.js';
import * as m0004 from './0004_stock.js';
import * as m0005 from './0005_uscita_inventario_riordino.js';
import * as m0006 from './0006_etichette_accessi_integrazione.js';
import * as m0007 from './0007_viste.js';
import * as m0008 from './0008_dati_base.js';
import * as m0009 from './0009_comandi_outbox_sistema.js';
import * as m0010 from './0010_outbox_primo_fallimento.js';
import * as m0011 from './0011_sessioni.js';
import * as m0012 from './0012_indice_storni.js';
import * as m0013 from './0013_indice_saldi_ubicazione.js';

/** All migrations, keyed by name; Kysely applies them in alphanumeric order. */
export const migrations: Readonly<Record<string, Migration>> = {
  '0001_anagrafiche': m0001,
  '0002_configurazione_spazi_articoli': m0002,
  '0003_ingresso_lavoro': m0003,
  '0004_stock': m0004,
  '0005_uscita_inventario_riordino': m0005,
  '0006_etichette_accessi_integrazione': m0006,
  '0007_viste': m0007,
  '0008_dati_base': m0008,
  '0009_comandi_outbox_sistema': m0009,
  '0010_outbox_primo_fallimento': m0010,
  '0011_sessioni': m0011,
  '0012_indice_storni': m0012,
  '0013_indice_saldi_ubicazione': m0013,
};

/** Master data tables (0001) plus the 44 tables of model v3 (0002-0006) and the command log (0009). */
export const EXPECTED_TABLES: readonly string[] = [
  // 0001 master data
  'RUOLO',
  'SEDE',
  'UTENTE',
  'FORNITORE',
  'ARTICOLO',
  'CLIENTE',
  'CORRIERE',
  'ORDINE_CLIENTE',
  'RIGA_ORDINE',
  'ORDINE_FORNITORE',
  'RIGA_ORDINE_FORNITORE',
  // v3 §A configuration
  'IMPOSTAZIONE',
  'MOTIVO_BLOCCO',
  'TIPO_ANOMALIA',
  // v3 §B-D spaces, articles, units, inbound
  'UBICAZIONE',
  'BAIA',
  'ARTICOLO_WMS',
  'CODICE_ARTICOLO',
  'UNITA_PRODOTTO',
  'PRENOTAZIONE_BAIA',
  'CARICO_INGRESSO',
  'DOCUMENTO_INGRESSO',
  'RIGA_DOCUMENTO_INGRESSO',
  'CARICO_DOCUMENTO',
  'ALLOCAZIONE_CARICO_RIGA',
  // v3 §E-F, H handling units, devices, scans, work
  'UNITA_LOGISTICA',
  'UNITA_LOGISTICA_CONTENUTO',
  'DISPOSITIVO',
  'ALLEGATO',
  'EVENTO_SCANSIONE',
  'RICEVIMENTO_RIGA',
  'TASK_WMS',
  'ANOMALIA',
  // v3 §G stock
  'MOVIMENTO_STOCK',
  'SALDO_STOCK',
  'RISERVA',
  // v3 §I-K outbound, inventory, reorder
  'LISTA_PRELIEVO',
  'TRASFERIMENTO',
  'RIGA_PRELIEVO',
  'NUMERATORE',
  'DDT_USCITA',
  'RIGA_DDT_USCITA',
  'SPEDIZIONE_USCITA',
  'SESSIONE_INVENTARIO',
  'RIGA_INVENTARIO',
  'PARAMETRO_RIORDINO',
  'PROPOSTA_RIORDINO',
  // v3 §L-M labels, access, integration
  'STAMPANTE_ETICHETTE',
  'MODELLO_ETICHETTA',
  'LAVORO_STAMPA',
  'TOKEN_ACCESSO',
  'CONNETTORE',
  'OUTBOX_EVENTO',
  'ESPORTAZIONE',
  'AUDIT_EVENTO',
  // 0009 idempotent command log
  'COMANDO_ESEGUITO',
  // 0011 human login sessions
  'SESSIONE',
];

export const EXPECTED_VIEWS: readonly string[] = ['V_AVANZAMENTO_CARICO', 'V_DISPONIBILITA'];
