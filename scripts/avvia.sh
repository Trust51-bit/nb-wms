#!/usr/bin/env bash
# Piano B: avvia NB WMS con Node.js 26.15 o successivo (Linux e macOS).
# Uso: ./scripts/avvia.sh   (oppure doppio clic su "Avvia NB-WMS.command" su Mac)
cd "$(dirname "$0")/.." || exit 1

pausa() {
  if [ -t 0 ]; then
    printf '\nPremi Invio per chiudere. '
    read -r _
  fi
}

errore() {
  printf '\nERRORE: %s\n' "$1" >&2
  pausa
  exit 1
}

if ! command -v node >/dev/null 2>&1; then
  errore "Node.js non è installato. Scaricalo da https://nodejs.org (versione 26.15 o successiva), installalo e riprova."
fi

versione="$(node --version | sed 's/^v//')"
maggiore="${versione%%.*}"
resto="${versione#*.}"
minore="${resto%%.*}"
if [ "$maggiore" -lt 26 ] || { [ "$maggiore" -eq 26 ] && [ "$minore" -lt 15 ]; }; then
  errore "Serve Node.js 26.15 o successivo; hai la versione $versione. Scarica quella nuova da https://nodejs.org e riprova."
fi

if [ ! -d node_modules ]; then
  echo "Primo avvio: installo le dipendenze (serve Internet, qualche minuto)..."
  npm ci || errore "Installazione delle dipendenze non riuscita. Controlla la connessione a Internet e riprova."
fi

if [ ! -f apps/web/dist/index.html ]; then
  echo "Costruisco l'interfaccia grafica..."
  npm -w @nbwms/web run build || errore "Costruzione dell'interfaccia non riuscita."
fi

node apps/server/bin/nbwms.mjs demo "$@"
codice=$?
if [ "$codice" -ne 0 ]; then
  printf '\nNB WMS si è fermato con un errore (codice %s).\n' "$codice" >&2
  pausa
  exit "$codice"
fi
