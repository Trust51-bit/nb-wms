// Row shapes of the stock read endpoints (codes and names are filled in by the server).

export type StockState = 'controllo' | 'disponibile' | 'bloccato';

export type GiacenzaRow = {
  id_articolo: number;
  id_ubicazione: number;
  id_sede: number;
  codice_ubicazione: string;
  stato_stock: StockState;
  quantita: number;
  aggiornato_il: string;
  articolo_codice: string;
  articolo_descrizione: string;
  articolo_serializzato: number;
  sede_nome: string;
};

export type DisponibilitaRow = {
  id_articolo: number;
  id_sede: number;
  fisica: number;
  in_controllo: number;
  bloccata: number;
  disponibile: number;
  riservata: number;
  libera: number;
  articolo_codice: string;
  articolo_descrizione: string;
  articolo_serializzato: number;
  sede_nome: string;
};

export type MovimentoRow = {
  id_movimento: number;
  tipo: string;
  id_articolo: number;
  id_unita_prodotto: number | null;
  quantita: number;
  id_sede: number;
  id_ubicazione_da: number | null;
  id_ubicazione_a: number | null;
  stato_da: string | null;
  stato_a: string | null;
  motivo_blocco: string | null;
  id_movimento_stornato: number | null;
  /** Id of the reversal that undid this movement, if any. */
  stornato_da: number | null;
  nota: string | null;
  registrato_il: string;
  articolo_codice: string;
  articolo_descrizione: string;
  ubicazione_da_codice: string | null;
  ubicazione_a_codice: string | null;
  sede_nome: string;
};

export type MovementTone = 'entrata' | 'uscita' | 'neutro';

/** Green for stock coming in, red for stock going out, grey for everything else (transfers...). */
export function movementTone(tipo: string): MovementTone {
  if (tipo === 'INBOUND' || tipo === 'ADJUSTMENT_IN') return 'entrata';
  if (tipo === 'OUTBOUND' || tipo === 'ADJUSTMENT_OUT') return 'uscita';
  return 'neutro';
}

export const STATE_TONE = {
  controllo: 'controllo',
  disponibile: 'disponibile',
  bloccato: 'bloccato',
} as const;

export type UbicazioneRow = {
  id_ubicazione: number;
  id_sede: number;
  codice: string;
  descrizione: string;
  tipo: string;
  zona: string | null;
  corsia: string | null;
  scaffale: string | null;
  livello: string | null;
  posizione: string | null;
  attiva: number;
  bloccata: number;
  sede_nome: string;
  articoli_in_giacenza: number;
};

export type RiservaRow = {
  id_riserva: number;
  id_articolo: number;
  id_sede: number;
  id_ordine_cliente: number | null;
  quantita: number;
  stato: string;
  creato_il: string;
  chiuso_il: string | null;
  articolo_codice: string;
  articolo_descrizione: string;
  sede_nome: string;
  ordine_codice: string | null;
};
