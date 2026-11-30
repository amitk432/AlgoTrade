#!/usr/bin/env bash
set -euo pipefail

# Run once on a fresh Oracle Cloud Ubuntu 22.04/24.04 ARM (VM.Standard.A1.Flex) instance:
#   curl -fsSL ... or bash bootstrap-vm.sh

sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg rsync ufw

if ! command -v docker >/dev/null 2>&1; then
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" | \
    sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo usermod -aG docker "$USER"
fi

# OCI Ubuntu images block ports 80/443 in default iptables rules; open them cleanly
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT || true
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT || true
if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save || true
fi

# Add a 4 GB swapfile on 1 GB RAM instances (e.g. VM.Standard.E2.1.Micro) to prevent OOM
TOTAL_MEM_KB=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
if [ "$TOTAL_MEM_KB" -lt 2097152 ] && [ ! -f /swapfile ]; then
  echo "Low RAM detected (${TOTAL_MEM_KB} kB). Creating 4G /swapfile..."
  sudo fallocate -l 4G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=4096
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  sudo sysctl vm.swappiness=20
  echo 'vm.swappiness=20' | sudo tee -a /etc/sysctl.conf >/dev/null
fi

mkdir -p "$HOME/algo-trading-platform"
echo "VM bootstrap complete. Re-login (or run 'newgrp docker') before running docker compose."
