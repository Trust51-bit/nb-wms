#!/usr/bin/env bash
# Doppio clic su Mac: avvia NB-WMS (il file accanto a questo) in una finestra del Terminale.
# NB-WMS stesso aspetta Invio prima di chiudere la finestra se c'è un errore.
cd "$(dirname "$0")" || exit 1
exec ./NB-WMS "$@"
