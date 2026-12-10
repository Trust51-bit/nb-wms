#!/usr/bin/env bash
# Linux: avvia NB-WMS (il file accanto a questo). Da terminale: ./avvia.sh
cd "$(dirname "$0")" || exit 1
chmod +x ./NB-WMS 2>/dev/null
exec ./NB-WMS "$@"
