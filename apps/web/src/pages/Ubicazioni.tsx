import { useState } from 'react';
import { CreateLocation, LOCATION_TYPE_OPTIONS } from '../actions/CreateLocation.js';
import { GenerateLocations } from '../actions/GenerateLocations.js';
import { ImportLocationsCsv } from '../actions/ImportLocationsCsv.js';
import { ChoiceSelect, useSites } from '../actions/pickers.js';
import { UpdateLocation } from '../actions/UpdateLocation.js';
import { Badge } from '../components/Badge.js';
import type { Column } from '../components/DataTable.js';
import { useToast } from '../components/Toast.js';
import { can } from '../permissions.js';
import { useSession } from '../session.js';
import type { UbicazioneRow } from '../stockTypes.js';
import { testi } from '../testi.js';
import { usePagedList } from '../usePagedList.js';
import { ListBody } from './ListBody.js';

const t = testi.ubicazioni;
const PAGE_SIZE = 100;
type Panel = { kind: 'crea' | 'genera' | 'importa' } | { kind: 'modifica'; row: UbicazioneRow };

const STATE_OPTIONS = [
  { value: '1', label: t.statoAttive },
  { value: '0', label: t.statoDisattivate },
];

export function Ubicazioni() {
  const { ruolo } = useSession();
  const toast = useToast();
  const sites = useSites();
  const [site, setSite] = useState('');
  const [type, setType] = useState('');
  const [active, setActive] = useState('');
  const [panel, setPanel] = useState<Panel | null>(null);

  const list = usePagedList<UbicazioneRow>('/ubicazioni', {
    id_sede: site === '' ? undefined : site,
    tipo: type === '' ? undefined : type,
    attiva: active === '' ? undefined : active,
    limite: PAGE_SIZE,
  });
  const mayEdit = can(ruolo, 'UpdateLocation');
  const filteredSite = site === '' ? null : Number(site);

  const columns: Column<UbicazioneRow>[] = [
    {
      key: 'codice',
      header: t.colCodice,
      render: (u) => <span className="cell-strong mono">{u.codice}</span>,
    },
    {
      key: 'descrizione',
      header: t.colDescrizione,
      render: (u) =>
        u.descrizione === u.codice ? <span className="cell-sub">—</span> : u.descrizione,
    },
    { key: 'tipo', header: t.colTipo, render: (u) => t.tipi[u.tipo] ?? u.tipo },
    { key: 'sede', header: t.colSede, render: (u) => u.sede_nome },
    {
      key: 'stato',
      header: t.colStato,
      render: (u) => (
        <span className="badge-group">
          <Badge tone={u.attiva === 1 ? 'disponibile' : 'neutro'}>
            {u.attiva === 1 ? t.attiva : t.disattivata}
          </Badge>
          {u.bloccata === 1 ? <Badge tone="bloccato">{t.bloccata}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'contenuto',
      header: t.colContenuto,
      render: (u) =>
        u.articoli_in_giacenza === 0 ? (
          <span className="cell-sub">{t.vuota}</span>
        ) : (
          t.articoli(u.articoli_in_giacenza)
        ),
    },
    ...(mayEdit
      ? [
          {
            key: 'azioni',
            header: testi.elenco.azioni,
            render: (u: UbicazioneRow) => (
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setPanel({ kind: 'modifica', row: u })}
                >
                  {t.modifica}
                </button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const close = () => setPanel(null);
  const done = () => {
    setPanel(null);
    list.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t.titolo}</h1>
          <p className="page-sub">{t.sottotitolo}</p>
        </div>
        <div className="page-actions">
          {can(ruolo, 'ImportLocationsCsv') ? (
            <button type="button" className="btn" onClick={() => setPanel({ kind: 'importa' })}>
              {t.importa}
            </button>
          ) : null}
          {can(ruolo, 'GenerateLocations') ? (
            <button type="button" className="btn" onClick={() => setPanel({ kind: 'genera' })}>
              {t.genera}
            </button>
          ) : null}
          {can(ruolo, 'CreateLocation') ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setPanel({ kind: 'crea' })}
            >
              {t.nuova}
            </button>
          ) : null}
        </div>
      </div>
      <div className="toolbar">
        <ChoiceSelect
          label={t.filtroSede}
          value={site}
          onChange={setSite}
          placeholder={testi.elenco.tutte}
          options={(sites.data ?? []).map((s) => ({ value: String(s.id_sede), label: s.nome }))}
        />
        <ChoiceSelect
          label={t.filtroTipo}
          value={type}
          onChange={setType}
          placeholder={testi.elenco.tutti}
          options={LOCATION_TYPE_OPTIONS}
        />
        <ChoiceSelect
          label={t.filtroStato}
          value={active}
          onChange={setActive}
          placeholder={testi.elenco.tutti}
          options={STATE_OPTIONS}
        />
      </div>
      <ListBody
        list={list}
        columns={columns}
        caption={t.titolo}
        rowKey={(u) => u.id_ubicazione}
        rowClass={(u) => (u.attiva === 1 ? undefined : 'row-muted')}
        emptyTitle={t.vuoto}
        emptyText={t.vuotoTesto}
      />
      {panel?.kind === 'crea' ? (
        <CreateLocation key="c" defaultSite={filteredSite} onClose={close} onDone={done} />
      ) : null}
      {panel?.kind === 'modifica' ? (
        <UpdateLocation
          key={panel.row.id_ubicazione}
          row={panel.row}
          onClose={close}
          onDone={done}
        />
      ) : null}
      {panel?.kind === 'genera' ? (
        <GenerateLocations
          key="g"
          defaultSite={filteredSite}
          onClose={close}
          onDone={(result) => {
            toast(t.risultatoGenera(result.creati, result.saltati.length), 'successo');
            done();
          }}
        />
      ) : null}
      {panel?.kind === 'importa' ? (
        <ImportLocationsCsv
          key="i"
          defaultSite={filteredSite}
          onClose={close}
          onDone={(result) => {
            toast(t.importate(result.creati), 'successo');
            done();
          }}
        />
      ) : null}
    </>
  );
}
