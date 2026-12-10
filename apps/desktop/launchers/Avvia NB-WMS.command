#!/usr/bin/env bash
# Doppio clic su Mac: avvia NB-WMS (il file accanto a questo) in una finestra del Terminale.
cd "$(dirname "$0")" || exit 1
./NB-WMS "$@"
codice=$?
if [ "$codice" -ne 0 ]; then
  printf '\nNB WMS si è fermato con un errore (codice %s).\nPremi Invio per chiudere. ' "$codice"
  read -r _
fi
exit "$codice"
