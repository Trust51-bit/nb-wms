#!/usr/bin/env bash
# Doppio clic su Mac: apre il Terminale e avvia NB WMS con Node.js 26.15 o successivo.
cd "$(dirname "$0")" || exit 1
exec ./scripts/avvia.sh "$@"
