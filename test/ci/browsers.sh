#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(uname)" = Linux ]; then
  for limit in 180 300 600; do
    if sudo env "PATH=$PATH" timeout -k 10 "$limit" npx playwright install-deps chromium webkit; then
      ready=yes
      break
    fi
    echo "the system packages were not in after $limit s, trying the next mirror"
    if [ -f /etc/apt/apt-mirrors.txt ]; then
      sudo sed -i '/azure\.archive/d' /etc/apt/apt-mirrors.txt
      cat /etc/apt/apt-mirrors.txt
    fi
    sudo dpkg --configure -a
  done
  [ "${ready:-}" = yes ]
fi

npx playwright install chromium webkit
