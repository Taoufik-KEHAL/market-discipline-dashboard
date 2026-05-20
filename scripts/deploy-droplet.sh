#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: ./scripts/deploy-droplet.sh user@droplet-ip [remote_dir]"
  exit 1
fi

TARGET="$1"
REMOTE_DIR="${2:-/opt/market-discipline-dashboard}"

echo "Preparing ${REMOTE_DIR} on ${TARGET}..."
ssh "$TARGET" "mkdir -p '$REMOTE_DIR'"

echo "Uploading application files..."
rsync -az --delete \
  --exclude '.git' \
  --exclude '.env' \
  --exclude 'dist' \
  --exclude 'node_modules' \
  --exclude 'npm-debug.log*' \
  ./ "$TARGET:$REMOTE_DIR/"

echo "Starting Docker Compose deployment..."
ssh "$TARGET" "cd '$REMOTE_DIR' && bash -s" <<'REMOTE_SCRIPT'
set -euo pipefail

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed on this droplet. Install Docker first, then rerun this script."
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is not available on this droplet. Install the Docker Compose plugin, then rerun this script."
  exit 1
fi

generate_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    date +%s%N | sha256sum | cut -d' ' -f1
  fi
}

if [[ ! -f .env ]]; then
  POSTGRES_PASSWORD="$(generate_secret)"
  APP_PASSWORD="$(generate_secret)"
  cat > .env <<EOF
APP_PORT=80
POSTGRES_DB=market_discipline_dashboard
POSTGRES_USER=market_discipline_app
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
APP_USERNAME=admin
APP_PASSWORD=${APP_PASSWORD}
EOF
fi

if ! grep -q '^APP_USERNAME=' .env; then
  printf '\nAPP_USERNAME=admin\n' >> .env
fi

if ! grep -q '^APP_PASSWORD=' .env; then
  printf 'APP_PASSWORD=%s\n' "$(generate_secret)" >> .env
fi

docker compose up -d --build
docker compose ps
REMOTE_SCRIPT

echo "Deployment complete."
