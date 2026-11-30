#!/usr/bin/env bash

set -euo pipefail

# Configuration
ENV_FILE=".env"
GARAGE_SERVICE="garage"
ZONE="dc1"
CAPACITY="1G"
LAYOUT_VERSION="1"
KEY_NAME="market-s3-app-key"

# Helpers
log() {
  echo "[INFO] $1"
}

error() {
  echo "[ERROR] $1" >&2
  exit 1
}

garage_exec() {
  docker compose exec -T "$GARAGE_SERVICE" /garage "$@"
}

# 1. Find buckets in .env
if [[ ! -f "$ENV_FILE" ]]; then
  error "$ENV_FILE file not found"
fi

buckets=()

while IFS= read -r line || [[ -n "$line" ]]; do
  # Match S3_*_BUCKET assignments
  if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?(S3_[a-zA-Z0-9_]*_BUCKET)[[:space:]]*= ]]; then
    bucket="${line#*=}"

    # Trim whitespace
    bucket="${bucket#"${bucket%%[![:space:]]*}"}"
    bucket="${bucket%"${bucket##*[![:space:]]}"}"

    # Remove surrounding quotes
    if [[ "$bucket" =~ ^\"(.*)\"$ ]] || [[ "$bucket" =~ ^\'(.*)\'$ ]]; then
      bucket="${BASH_REMATCH[1]}"
    fi

    [[ -z "$bucket" ]] && error "Empty bucket value in $line"

    buckets+=("$bucket")
    log "Found bucket: $bucket"
  fi
done < "$ENV_FILE"

if [[ ${#buckets[@]} -eq 0 ]]; then
  error "No S3_*_BUCKET variables found in $ENV_FILE"
fi

# 2. Get Garage node ID
log "Getting Garage node ID..."

status_output=$(garage_exec status)

node_id=$(echo "$status_output" | awk '
  /^==== HEALTHY NODES ====/ { found=1; next }
  found && $1 ~ /^[[:xdigit:]]{16}$/ { print $1; exit }
')

if [[ -z "$node_id" ]]; then
  error "Could not find Garage node ID"
fi

log "Garage node ID: $node_id"

# 3. Configure layout
log "Assigning node to layout..."

garage_exec layout assign \
  -z "$ZONE" \
  -c "$CAPACITY" \
  "$node_id" \
  >/dev/null

log "Applying layout..."

garage_exec layout apply --version "$LAYOUT_VERSION" >/dev/null

wait_layout() {
  local max_attempts=60
  local delay=0.5
  local attempt=1
  local output

  while (( attempt <= max_attempts )); do
    if output=$(garage_exec bucket list 2>&1); then
      log "Garage layout is ready"
      return 0
    fi

    if [[ "$output" == *"Layout not ready"* ]]; then
      log "Layout is not ready yet ($attempt/$max_attempts)"
    else
      error "Failed to check Garage layout: $output"
    fi

    sleep "$delay"s # in sec
    ((attempt++))
  done

  return 1
}


if ! wait_layout; then
  error "Garage layout did not become ready!"
fi

# 4. Create application key
log "Creating application key: $KEY_NAME"

key_output=$(garage_exec key create "$KEY_NAME")
access_key_id=$(echo "$key_output" | awk -F': *' '$1 == "Key ID" { print $2 }')
secret_access_key=$(echo "$key_output" | awk -F': *' '$1 == "Secret key" { print $2 }')

if [[ -z "$access_key_id" || -z "$secret_access_key" ]]; then
  error "Failed to extract S3 credentials"
fi

log "Successfully generated S3 credentials"

# Copy keys to .env
log "Updating S3 credentials in $ENV_FILE"

temp_file=$(mktemp)

awk \
  -v access_key_id="$access_key_id" \
  -v secret_access_key="$secret_access_key" '
  /^[[:space:]]*(export[[:space:]]+)?AWS_ACCESS_KEY_ID[[:space:]]*=/ { next }
  /^[[:space:]]*(export[[:space:]]+)?AWS_SECRET_ACCESS_KEY[[:space:]]*=/ { next }
  { print }
  END {
    print "AWS_ACCESS_KEY_ID=" access_key_id
    print "AWS_SECRET_ACCESS_KEY=" secret_access_key
  }
' "$ENV_FILE" > "$temp_file"

mv "$temp_file" "$ENV_FILE"

# 5. Create buckets and grant permissions
for bucket in "${buckets[@]}"; do
  log "Creating bucket: $bucket"
  garage_exec bucket create "$bucket" >/dev/null
  log "Granting permissions to $KEY_NAME for bucket: $bucket"
  garage_exec bucket allow \
    --read \
    --write \
    --owner \
    "$bucket" \
    --key "$KEY_NAME" \
    >/dev/null
done

# 6. Allow website access
log "Granting website access"

for bucket in "${buckets[@]}"; do
  garage_exec bucket website --allow "$bucket" >/dev/null
done

# 7. Display results
log "Created buckets:"
garage_exec bucket list

log "Application key information:"
garage_exec key info "$KEY_NAME"

log "Garage S3 initialization completed successfully!"
