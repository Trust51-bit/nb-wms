// Static content of the demo database (Italian, as the user sees it). Ids are the "CRM" ids
// the master-data command expects; they are fixed so the seed can be resumed safely.

export const SITE_MAIN = 1;
export const SITE_SECONDARY = 2;

export const SITES = [
  {
    id: SITE_MAIN,
    nome: 'Sede principale – Milano',
    tipo: 'centrale',
    indirizzo: 'Via Roma 10, 20100 Milano',
  },
  {
    id: SITE_SECONDARY,
    nome: 'Magazzino secondario – Bologna',
    tipo: 'locale',
    indirizzo: 'Via Emilia 25, 40100 Bologna',
  },
] as const;

export const SUPPLIERS = [
  {
    id: 1,
    ragione_sociale: 'Tecnodistribuzione S.r.l.',
    partita_iva: 'IT01234567890',
    referente: 'Marco Bianchi',
    email: 'ordini@tecnodistribuzione.example',
  },
  {
    id: 2,
    ragione_sociale: 'Componenti Italia S.p.A.',
    partita_iva: 'IT09876543210',
    referente: 'Giulia Verdi',
    email: 'vendite@componenti.example',
  },
] as const;

export const CUSTOMERS = [
  {
    id: 1,
    ragione_sociale: 'Studio Rossi Associati',
    citta: 'Milano',
    provincia: 'MI',
    cap: '20121',
    partita_iva: 'IT11111111111',
  },
  {
    id: 2,
    ragione_sociale: 'Officine Meccaniche Neri',
    citta: 'Bologna',
    provincia: 'BO',
    cap: '40121',
    partita_iva: 'IT22222222222',
  },
  {
    id: 3,
    ragione_sociale: 'Scuola Media Leonardo da Vinci',
    citta: 'Torino',
    provincia: 'TO',
    cap: '10121',
    partita_iva: 'IT33333333333',
  },
] as const;

export type DemoArticle = {
  codice: string;
  descrizione: string;
  categoria: string;
  costo: number;
  serial: boolean;
};

// The last five are managed by serial unit.
export const ARTICLES: readonly DemoArticle[] = [
  {
    codice: 'SSD-480',
    descrizione: 'SSD SATA 480 GB',
    categoria: 'Archiviazione',
    costo: 42,
    serial: false,
  },
  {
    codice: 'SSD-1TB',
    descrizione: 'SSD NVMe 1 TB',
    categoria: 'Archiviazione',
    costo: 78,
    serial: false,
  },
  {
    codice: 'RAM-8-D4',
    descrizione: 'Memoria DDR4 8 GB',
    categoria: 'Memorie',
    costo: 24,
    serial: false,
  },
  {
    codice: 'RAM-16-D4',
    descrizione: 'Memoria DDR4 16 GB',
    categoria: 'Memorie',
    costo: 44,
    serial: false,
  },
  {
    codice: 'RAM-16-SO',
    descrizione: 'Memoria SO-DIMM DDR4 16 GB',
    categoria: 'Memorie',
    costo: 48,
    serial: false,
  },
  {
    codice: 'CAV-HDMI-2',
    descrizione: 'Cavo HDMI 2 m',
    categoria: 'Cavi',
    costo: 4.5,
    serial: false,
  },
  {
    codice: 'CAV-DP-2',
    descrizione: 'Cavo DisplayPort 2 m',
    categoria: 'Cavi',
    costo: 6,
    serial: false,
  },
  {
    codice: 'CAV-USBC-1',
    descrizione: 'Cavo USB-C 1 m',
    categoria: 'Cavi',
    costo: 3.2,
    serial: false,
  },
  {
    codice: 'CAV-LAN-5',
    descrizione: 'Cavo di rete Cat6 5 m',
    categoria: 'Cavi',
    costo: 2.8,
    serial: false,
  },
  {
    codice: 'ALIM-65W',
    descrizione: 'Alimentatore USB-C 65 W',
    categoria: 'Alimentazione',
    costo: 18,
    serial: false,
  },
  {
    codice: 'ALIM-NB-90',
    descrizione: 'Alimentatore notebook universale 90 W',
    categoria: 'Alimentazione',
    costo: 21,
    serial: false,
  },
  {
    codice: 'DOCK-USBC',
    descrizione: 'Docking station USB-C',
    categoria: 'Docking',
    costo: 95,
    serial: false,
  },
  {
    codice: 'DOCK-TB4',
    descrizione: 'Docking station Thunderbolt 4',
    categoria: 'Docking',
    costo: 190,
    serial: false,
  },
  {
    codice: 'TAST-IT',
    descrizione: 'Tastiera italiana USB',
    categoria: 'Periferiche',
    costo: 12,
    serial: false,
  },
  {
    codice: 'TAST-WL',
    descrizione: 'Tastiera wireless italiana',
    categoria: 'Periferiche',
    costo: 29,
    serial: false,
  },
  {
    codice: 'MOUSE-OT',
    descrizione: 'Mouse ottico USB',
    categoria: 'Periferiche',
    costo: 6.5,
    serial: false,
  },
  {
    codice: 'MOUSE-WL',
    descrizione: 'Mouse wireless',
    categoria: 'Periferiche',
    costo: 14,
    serial: false,
  },
  {
    codice: 'WEBCAM-FHD',
    descrizione: 'Webcam Full HD',
    categoria: 'Periferiche',
    costo: 35,
    serial: false,
  },
  {
    codice: 'CUFFIE-USB',
    descrizione: 'Cuffie con microfono USB',
    categoria: 'Periferiche',
    costo: 27,
    serial: false,
  },
  {
    codice: 'HUB-USB4',
    descrizione: 'Hub USB 3.0 a 4 porte',
    categoria: 'Periferiche',
    costo: 9,
    serial: false,
  },
  {
    codice: 'NB-14-I5',
    descrizione: 'Notebook 14" Core i5, 16 GB, 512 GB',
    categoria: 'Notebook',
    costo: 640,
    serial: true,
  },
  {
    codice: 'NB-15-I7',
    descrizione: 'Notebook 15,6" Core i7, 32 GB, 1 TB',
    categoria: 'Notebook',
    costo: 980,
    serial: true,
  },
  {
    codice: 'NB-13-R5',
    descrizione: 'Notebook 13" Ryzen 5, 16 GB, 512 GB',
    categoria: 'Notebook',
    costo: 590,
    serial: true,
  },
  {
    codice: 'MON-27-4K',
    descrizione: 'Monitor 27" 4K IPS',
    categoria: 'Monitor',
    costo: 310,
    serial: true,
  },
  {
    codice: 'MON-24-FHD',
    descrizione: 'Monitor 24" Full HD',
    categoria: 'Monitor',
    costo: 120,
    serial: true,
  },
];

/** Units per serial article, in the order of the serial articles above. */
export const SERIAL_UNIT_COUNTS = [3, 4, 5, 6, 3] as const;

export const DEMO_USERS = [
  { account: 'admin', nome: 'Anna', cognome: 'Amministratrice', ruolo: 'amministratore' },
  { account: 'magazzino', nome: 'Mario', cognome: 'Magazziniere', ruolo: 'tecnico_magazzino' },
  { account: 'logistica', nome: 'Luisa', cognome: 'Logistica', ruolo: 'logistica' },
  { account: 'consulta', nome: 'Carlo', cognome: 'Consultazione', ruolo: 'consultazione' },
] as const;

export const DEMO_PASSWORD = 'demo';
export const DEMO_EMAIL_DOMAIN = 'demo.nbwms';
