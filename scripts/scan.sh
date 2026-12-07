#!/usr/bin/env bash

# Scan Docker image for vulnerabilities using Trivy
# Examples:
# - scripts/scan.sh <image_name>
# - SCAN_MAX=25 scripts/scan.sh <image_name>

TRIVY_IMAGE="aquasec/trivy:0.77.0"
SEVERITY="CRITICAL,HIGH"
ALLOWED=${SCAN_MAX:-9999}

result=$(
  docker run \
    --rm \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v .trivy:/root/.cache/ \
    $TRIVY_IMAGE \
    image \
    --scanners vuln \
    --severity $SEVERITY \
    --exit-code 1 \
    --ignore-unfixed \
    -f json \
    --quiet \
    $1
)

IMAGE=$(echo "$result" | jq '.ArtifactName')
VULN=$(echo "$result" | jq '.Results | map(select(.Vulnerabilities | length > 0)) | map(.Vulnerabilities | length) | add')
PASS="fail"

if [[ VULN -le ALLOWED ]]; then
  PASS="pass"
fi

echo "image=$IMAGE"
echo "severity=$SEVERITY"
echo "found=$VULN"
echo "max-allowed=$ALLOWED"
echo "gate-pass=$PASS"

if [[ "$PASS" == "fail" ]]; then
  exit 1
else
  exit 0
fi
