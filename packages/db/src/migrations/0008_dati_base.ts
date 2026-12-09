import type { Kysely } from 'kysely';
import { runDdl } from './ddl.js';

// v3 §P: base data (block reasons, anomaly types, settings).
// Translated from db/schema_wms_unificato_v3.sql following docs/db/MAPPATURA.md.
const DDL = `
INSERT INTO MOTIVO_BLOCCO (codice, descrizione) VALUES
 ('IN_VERIFICA','In attesa di verifica tecnica'),
 ('QUARANTENA','Quarantena'),
 ('DANNEGGIATO','Danneggiato'),
 ('NON_FUNZIONANTE','Non funzionante'),
 ('ANOMALIA','Anomalia documentale o di identificazione');

INSERT INTO TIPO_ANOMALIA (codice, descrizione, blocca_chiusura_carico, richiede_autorizzazione) VALUES
 ('MERCE_SENZA_DDT','Merce senza documento',1,0),
 ('DDT_SENZA_MERCE','Documento senza merce',1,0),
 ('ECCEDENZA','Quantità oltre il documento',1,1),
 ('MANCANZA','Quantità inferiore al documento',1,1),
 ('BARCODE_ILLEGGIBILE','Codice illeggibile',0,0),
 ('CODICE_NON_IDENTIFICATO','Codice non riconosciuto',1,0),
 ('SCANSIONE_DUPLICATA','Unità già ricevuta',0,0),
 ('DDT_DUPLICATO','Documento già registrato',1,0),
 ('DANNEGGIAMENTO','Merce danneggiata',1,0),
 ('ARTICOLO_IN_PIU_DDT','Articolo presente in più documenti',0,0),
 ('DDT_TARDIVO','Documento arrivato dopo la merce',1,0),
 ('PALLET_MISTO','Pallet con righe di più documenti',0,0),
 ('DESTINAZIONE_ERRATA','Destinazione errata',1,1),
 ('SERIALE_DIVERSO','Seriale diverso da quello atteso',1,0),
 ('UNITA_GIA_PRESENTE','Esemplare già presente in magazzino',1,0),
 ('CONFLITTO_SINCRONIZZAZIONE','Conflitto dopo lavoro offline',1,0),
 ('ALTRO','Altro',1,0);

INSERT INTO IMPOSTAZIONE (chiave, valore, descrizione) VALUES
 ('modulo.resi','false','Etichette e schermata dedicata ai rientri cliente'),
 ('modulo.canali_online','false','Ordini e resi da e-commerce e marketplace'),
 ('modulo.prenotazione_baie','true','Calendario degli arrivi'),
 ('modulo.riordino','true','Proposte di riordino'),
 ('ricezione.richiede_controllo','true','Tutta la merce in ingresso passa dal controllo umano'),
 ('rientro.chiedi_proprieta','true','Campo proprietà facoltativo sugli esemplari rientrati'),
 ('inventario.conta_cieca_default','true','Le quantità teoriche non sono mostrate durante la conta');
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
