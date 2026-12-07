#!/bin/bash

REQUIRED_ENV_VARS=(
  'DB_PASSWORD'
  'RABBITMQ_PASSWORD'
  'JWT_PRIVATE_KEY'
  'JWT_PUBLIC_KEY'
  'REFRESH_TOKEN_PEPPER'
  'AWS_SECRET_ACCESS_KEY'
  'AWS_ACCESS_KEY_ID'
)

for var in "${REQUIRED_ENV_VARS[@]}"; do
  if [[ -z "${!var}" ]]; then
    echo "$var was not found. Set it in .env"
    exit 1
  fi
done

pulumi config set-all \
  --plaintext nodeEnv=development \
  --secret dbPassword=$DB_PASSWORD \
  --secret rabbitmqPassword=$RABBITMQ_PASSWORD \
  --secret jwtPrivateKey=$JWT_PRIVATE_KEY \
  --secret jwtPubKey=$JWT_PUBLIC_KEY \
  --secret refreshTokenPepper=$REFRESH_TOKEN_PEPPER \
  --secret awsSecretAccessKey=$AWS_SECRET_ACCESS_KEY \
  --secret awsAccessKeyId=$AWS_ACCESS_KEY_ID
