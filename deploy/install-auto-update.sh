#!/usr/bin/env bash
# Installe la mise à jour automatique (une seule fois, sur la machine) : bash deploy/install-auto-update.sh
# Ensuite, chaque nouveauté poussée sur main est en ligne sur la machine en moins de 5 min (+ le temps du build).
# Désinstaller : sudo systemctl disable --now selio-update.timer
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
USER_NAME="${SUDO_USER:-$USER}"
RUN_PATH="$(sudo -u "$USER_NAME" bash -lc 'echo $PATH' 2>/dev/null || echo "$PATH")"
for f in selio-update.service selio-update.timer; do
  sed -e "s#__USER__#$USER_NAME#g" -e "s#__REPO__#$REPO#g" -e "s#__PATH__#$RUN_PATH#g" "$REPO/deploy/systemd/$f" | sudo tee "/etc/systemd/system/$f" >/dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable --now selio-update.timer
echo "Mise à jour automatique installée. Première vérification maintenant :"
sudo systemctl start selio-update.service || true
sudo journalctl -u selio-update.service -n 20 --no-pager
