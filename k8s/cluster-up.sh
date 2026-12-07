#!/usr/bin/env bash
cd "$(dirname "${BASH_SOURCE[0]}")"

# Create Kind cluster
kind create cluster --config ./kind-config.yml --wait 2m
# Check clusters: kind get clusters

# Load images
kind load docker-image marketplace-api:1 --name marketplace-kind
# Check loaded images: docker exec -it marketplace-kind-control-plane crictl images
