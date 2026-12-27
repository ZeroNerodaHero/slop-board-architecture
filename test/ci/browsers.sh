#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

settle() {
  local said waited=0
  until said="$(sudo dpkg --configure -a 2>&1)"; do
    echo "$said"
    if [[ "$said" != *"lock was locked by another process"* ]]; then
      echo "::error::dpkg could not set up what the stopped install left"
      return 1
    fi
    if [ "$waited" -ge 60 ]; then
      echo "::error::the stopped install still held the package lock after $waited s"
      return 1
    fi
    sleep 2
    waited=$((waited + 2))
  done
  echo "$said"
}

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
    settle
  done
  [ "${ready:-}" = yes ]
fi

npx playwright install chromium webkit
