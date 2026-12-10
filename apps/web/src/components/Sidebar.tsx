import type { Route } from '../router.js';
import { testi } from '../testi.js';
import { Icon, type IconName } from './Icon.js';

type Item = { href: string; label: string; icon: IconName; match: (r: Route) => boolean };

const named = (name: Route['name']) => (r: Route) => r.name === name;
const anag = (tipo: string) => (r: Route) => r.name === 'anagrafiche' && r.params.tipo === tipo;

const SECTIONS: ReadonlyArray<{ label: string; items: readonly Item[] }> = [
  {
    label: testi.nav.sezioni.panoramica,
    items: [{ href: '#/', label: testi.nav.cruscotto, icon: 'home', match: named('cruscotto') }],
  },
  {
    label: testi.nav.sezioni.magazzino,
    items: [
      { href: '#/giacenze', label: testi.nav.giacenze, icon: 'boxes', match: named('giacenze') },
      {
        href: '#/disponibilita',
        label: testi.nav.disponibilita,
        icon: 'layers',
        match: named('disponibilita'),
      },
      { href: '#/movimenti', label: testi.nav.movimenti, icon: 'swap', match: named('movimenti') },
      {
        href: '#/ubicazioni',
        label: testi.nav.ubicazioni,
        icon: 'pin',
        match: named('ubicazioni'),
      },
      { href: '#/riserve', label: testi.nav.riserve, icon: 'bookmark', match: named('riserve') },
    ],
  },
  {
    label: testi.nav.sezioni.dati,
    items: [
      {
        href: '#/anagrafiche/articoli',
        label: testi.nav.articoli,
        icon: 'tag',
        match: anag('articoli'),
      },
      { href: '#/anagrafiche/sedi', label: testi.nav.sedi, icon: 'building', match: anag('sedi') },
      {
        href: '#/anagrafiche/clienti',
        label: testi.nav.clienti,
        icon: 'users',
        match: anag('clienti'),
      },
      {
        href: '#/anagrafiche/fornitori',
        label: testi.nav.fornitori,
        icon: 'truck',
        match: anag('fornitori'),
      },
      {
        href: '#/anagrafiche/ordini',
        label: testi.nav.ordini,
        icon: 'receipt',
        match: anag('ordini'),
      },
      { href: '#/anomalie', label: testi.nav.anomalie, icon: 'alert', match: named('anomalie') },
    ],
  },
  {
    label: testi.nav.sezioni.amministrazione,
    items: [
      { href: '#/sistema', label: testi.nav.sistema, icon: 'settings', match: named('sistema') },
    ],
  },
];

export function Sidebar({ route }: { route: Route }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <img src="./logo.svg" alt="" />
        <div>
          {testi.app.nome}
          <small>{testi.app.sottotitolo}</small>
        </div>
      </div>
      <nav aria-label={testi.nav.principale}>
        {SECTIONS.map((section) => (
          <div key={section.label}>
            <div className="nav-label">{section.label}</div>
            {section.items.map((item) => (
              <a
                key={item.href}
                className="nav-link"
                href={item.href}
                aria-current={item.match(route) ? 'page' : undefined}
              >
                <Icon name={item.icon} />
                {item.label}
              </a>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  );
}
