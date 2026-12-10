#!/usr/bin/env bash
# Linux: avvia NB-WMS (il file accanto a questo). Da terminale: ./avvia.sh
cd "$(dirname "$0")" || exit 1
chmod +x ./NB-WMS 2>/dev/null
./NB-WMS "$@"
codice=$?
if [ "$codice" -ne 0 ] && [ -t 0 ]; then
  printf '\nNB WMS si è fermato con un errore (codice %s).\nPremi Invio per chiudere. ' "$codice"
  read -r _
fi
exit "$codice"
