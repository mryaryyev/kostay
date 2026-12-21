#!/bin/bash
# Stop at the first failing step, so a failed migration never reaches the running containers
set -euo pipefail

# PRODUCTION
git reset --hard
git checkout main
git pull origin main

# Build the new image while the old containers keep running
docker compose build

# Apply new PostgreSQL migrations from the new image (one-off container, removed afterwards).
# If this fails, the old containers keep serving.
docker compose run --rm --no-deps kostay-api npm run migration:run:image

# Swap to the new image (a few seconds of downtime)
docker compose up -d

# Remove old unused images to free disk space
docker image prune -f
