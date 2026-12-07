# Marketplace API (coursework)

## About

E-commerce platform that allows users to buy/sell goods.

User stories:

- As a seller I want to place my product, so that I can sell it
- As a seller I want to create auction, so that buyers can compete for the best offer
- As a seller I want to edit a product, so that I can change its details
- As a seller I want to hide a product, so that I can make it temporarily hidden
  from the buyers without complete deletion
- As a seller I want to create discount for the product, so that it gets more
  attention from the buyers
- As a buyer I want to apply search filters, so that I can find a product
- As a buyer I want to negotiate with a buyer, so that I can make my own offer
- As a buyer I want to make a bid, so that I can make a better offer then the other
  buyers
- As a buyer I want to save a product, so that I can find it later
- As a buyer I want to get notification about saved products price change, so
  that I am informed about products that I am interested about
- As a buyer I want to rate the seller, so that others can be acknowledged about
  my experience
- As a registered user I want to change by profile details, so that other
  members see accurate and up-to-date information about me
- As a registered user I want to permanently delete my account, so that all my
  personal data is removed from the company servers
- As an admin I want to create product categories, so that more products can be
  listed on the platform
- As an admin I want to review a recently created product, so that it complies
  with platform rules

## Domain (entities, relations)

- User
  - 1-to-1 with Cart
  - 1-to-M with Product
  - M-to-M with Order
  - 1-to-M with Payment
- Product
  - 1-to-1 with User
  - 1-to-M with Cart
  - 1-to-M with Order
- Cart
  - 1-to-1 with User
  - 1-to-M with Product
- Order
  - 1-to-1 with Payment
  - M-to-M with User
  - 1-to-M with Product
- Payment
  - 1-to-1 with Order
  - 1-to-M with User

| ✔   | Domain requirements                                                  |
| :-- | :------------------------------------------------------------------- |
| ✅  | ≥ 2 user roles with different rights                                 |
| ✅  | Limited resource, competing for it (balance, seats, slots)           |
| ✅  | Operation with irreversible effect (payment, reservation, write-off) |
| ✅  | Event, about which someone needs to be notified                      |
| ✅  | Entity with files (photos, documents, avatars)                       |
| ✅  | Data that is read frequently and rarely changed                      |
| ✅  | 4–6 entities with relationships and at least one “heavy” query       |

## Architectural decisions

- DB: Postgres
- Compute model: ?
- Asynchronicity: ?
- Auth: ?
- Deploy: ?

## Trade-offs

- Postgres because I need consistency for payments; entities have clear
  relations; may need complex analytical queries

## Decisions journal

## Configuration

### Environment variables

Copy to .env

```env
# (optional) Port used by server
PORT=3000
# Postgres user name
DB_USER=admin
# Postgres password
DB_PASSWORD=some_strong_password
# Postgres database name
DB_NAME=market
# Postgres database host (in Docker should point to service name)
DB_HOST=pgbouncer
# Postgres database port
DB_PORT=5433
# Postgres full connection url
DB_URL=postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}
# (optional) Pact broker
# PACT_BROKER_URL=http://127.0.0.1:20201
# RabbitMQ
RABBITMQ_USER=app
RABBITMQ_PASSWORD=app
RABBITMQ_URL=amqp://${RABBITMQ_USER}:${RABBITMQ_PASSWORD}@rabbit:5672
# Redis (cache)
REDIS_CACHE_HOST=redis
REDIS_CACHE_PORT=6379
REDIS_URL=redis://${REDIS_CACHE_HOST}:${REDIS_CACHE_PORT}
# Redis (jobs)
REDIS_JOBS_HOST=redis-jobs
REDIS_JOBS_PORT=6379
REDIS_JOBS_URL=redis://${REDIS_JOBS_HOST}:${REDIS_JOBS_PORT}
# Rate limit window in seconds
RATE_LIMIT_TTL=60
# Rate limit number of requests per window
RATE_LIMIT_LIMIT=100
```

### How to start

Local development:

```sh
# 1. Install dependencies
pnpm i
# 2. Prepare .env (see .env.example)
# 3. Start Garage – S3-compatible storage for files uploading. For single bucket compose.yaml already allows creating default bucket, otherwise comment garage.environment and garage.command and run scripts/garage-init.sh after started Garage service – it will automatically setup Garage and add AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY to the .env
docker compose up -d garage
# Admin UI is at http://127.0.0.1:20403
# (optional) Run Nginx to simulate CDN – all file urls will point to CDN, otherwise pre-signed URLs are used
# docker compose up -d cdn
# Allow anonymous access to the bucket
# docker compose exec -T garage /garage bucket website --allow <bucket>
# 4. Prepare PostgreSQL, Redis, RabbitMQ either locally (make sure that correct hosts and ports are defined in .env), or bootstrap them via Docker
# docker compose up -d db redis redis-jobs rabbit
# 5. Run migrations (see "Migrations and seeding")
# 6. Run dev server
pnpm start:dev
```

#### Docker

Startup all services (server listens at port `3000`):

```sh
# Garage may require separate bootstrap with initialization step (see "How to start" above)
docker compose up -d
# Watch mode
docker compose up -d --watch
```

How to startup just a database:

```sh
docker compose up -d db
```

...and connect using psql (use user and database specified in .env):

```sh
docker compose exec db psql -U admin -d market
```

Database user's password rotation example:

1. Create "db_password" file in "secrets" folder with initial password (must
   match with password in
   init.sql; default is `app-v1-password`).
2. Start docker: `docker compose up -d`
3. Make request `curl -s localhost:3000/db` and remember `uptimeSec` from the
   response
4. Make password rotation: call `bash rotate.sh`
5. Make another request and compare elapsed time using `uptimeSec` – it must
   increase (rotation happen without restart).
6. Stop docker: `docker compose down -v`. On next start make sure that initial
   passwords match (as in the first step)

### Migrations and seeding

Migrations:

```sh
NAME=your_migration_name pnpm migrate:generate # Generate migration
pnpm migrate # Run migration
pnpm migrate:revert # Revert migration
pnpm migrate:show # List migrations
```

Using Docker:

```sh
docker compose exec -T backend pnpm migrate
```

Seeding (dangerous: it drops database):

```sh
pnpm seed
# with custom number of orders and listings
pnpm seed --listings=100000 --orders=100000
```

Using Docker:

```sh
docker compose up -d --wait
docker compose exec -T backend pnpm seed
# Check
docker compose exec -T db sh -c "psql -h localhost -p 5432 -U admin -d market -c 'select count(*) from users;'"
```

## Data layer ops

Backup:

```sh
docker compose up -d db --wait
pnpm backup
```

Backup drill:

```sh
docker compose up -d db --wait
# Finds the the latest file in backups/ or pass the file name explicitly (e.g., backup_file.dump)
pnpm backup:drill
```

PgBouncer admin console:

```sh
docker compose up -d pgbouncer --wait
psql postgres://admin:<password>@127.0.0.1:20101/pgbouncer
# or
docker compose exec -T pgbouncer sh -c "psql -p 5433 -U admin -d pgbouncer -h 127.0.0.1 -Atc \"show pools;\""
```

Why PgBouncer in Transaction mode? Transaction mode allows holding connection
for the duration of the transaction. This is a golden mean between Session and
Statement modes. Session mode is almost the same as no pooling, while Statement mode
is too strict. Caveats: session-wide features are not available (e.g., advisory
lock, `SET`, `RESET`, `LISTEN`, `NOTIFY`, etc).

## Kubernetes

Prerequisites:

- Install Kind – k8s cluster; my version: 0.33.0
- Install Pulumi – IaC; my version v3.279.0

How to start:

```sh
# 0. Prepare image with Nest.js app
pnpm image:build

# 1. Create cluster and add image
pnpm cluster:up
# Check: kubectl config get-contexts
# (optionally) Set kubectl context: kubectl cluster-info --context kind-marketplace-kind

# 2. Set local backend for the Pulumi
cd infra/pulumi
pulumi login file://./

# 3. Install deps (skip if they are already installed)
pulumi install

# 4. Init stack
pulumi stack init

# 5. Set configuration and secrets. Values are taken from the .env
pnpm setup-config:dev

# 6. Check applicable changes
pulumi preview

# 7. Apply
pulumi up --yes

# If everything is ok, the app is ready at http://127.0.0.1:4000 (port is defined in k8s/kind-config.yml)

# Check Pods status
kubectl get pods -n marketplace
# Check Pod logs in case of errors
kubectl logs -n marketplace <pod_name>
```

Clean up:

```sh
cd infra/pulumi
# Destroy all existing resources in the stack, but not the stack itself
pulumi destroy
# Delete stack
pulumi stack rm <stack_name>

cd ../../
# Delete cluster
pnpm cluster:down
```

## Tests

```sh
# Unit
pnpm test

# Integration
pnpm test:integration

# E2E
pnpm test:e2e
```

Test isolation strategy:

- ROLLBACK for integration tests – fast enough for this type of tests, no need
  for session-wide features
- TRUNCATE for E2E – fast enough too, allows testing code that manages
  transactions itself

### Pact

```sh
# Generate pact – consumer expectations
pnpm test:contract

# Verify pact against real backend locally without broker (no PACT_BROKER_URL)
pnpm verify:provider
```

Example publication and verification via Pact Broker:

```sh
# Bootstrap broker
docker compose --profile pact up -d --wait pact-broker

# Publish pact to the broker (generate pact file using pnpm test:contract)
curl -s -X PUT 'http://127.0.0.1:20201/pacts/provider/marketplace-api/consumer/web/version/1.0.0' -H 'Content-Type: application/json' -d @pacts/web-marketplace-api.json -o /dev/null -w 'publish → %{http_code}\n'

# Deployable? "deployable":null = No
curl -s 'http://127.0.0.1:20201/can-i-deploy?pacticipant=web&version=1.0.0&to=prod'

# Verify –> output: "...is being verified..."
# Requires PACT_BROKER_URL (in .env or inline)
pnpm verify:provider

# Publish verification
curl -s -X PUT 'http://127.0.0.1:20201/pacticipants/marketplace-api/versions/1.0.0/tags/prod' -H 'Content-Type: application/json' -o /dev/null -w 'tag marketplace-api@1.0.0 → prod: %{http_code}\n'

# Deployable? "deployable":true = Yes
curl -s 'http://127.0.0.1:20201/can-i-deploy?pacticipant=web&version=1.0.0&to=prod'

# Stop and remove broker
docker compose --profile pact down -v
```

## Auth

| Variable               | Purpose                                                | Source  | Format                 |
| ---------------------- | ------------------------------------------------------ | ------- | ---------------------- |
| `JWT_KID`              | active verification key id                             | storage | string (`k1`, `k2`, …) |
| `JWT_PRIVATE_KEY`      | private key                                            | storage | base64 from SPKI PEM   |
| `JWT_PUBLIC_KEY`       | public key                                             | storage | base64 from SPKI PEM   |
| `JWT_PUBLIC_KEYS`      | object with all kid - public keys: `{kid: public PEM}` | storage | base64 from JSON       |
| `REFRESH_TOKEN_PEPPER` | pepper for refresh token hashing                       | storage | base64, 32 bytes       |
| `JWT_HS_SECRET`        | symmetric key (only for HS256; is not used here)       | storage | base64, 32 bytes       |

For keys I have selected ES256 – asymmetric, smaller size and faster
verification than RS256. Also RS256 is not recommended by the OWASP.

Resource ownership is checked at service level.

User role stored in the token is a cache – it cannot be used to check role,
because it exists in frozen state, which may differ with the state in DB.

Logout is 2 steps: revoke access token (via denylist), revoke all refresh tokens
(from the same family). Unrevoked refresh token still allows getting new pair.

Two parallel requests for token refreshing could try to refresh the same token.
To prevent that issue I use short (1s) window that allows re-using the same cached pair
during repeated refreshing.

Keys should be rotated using overlap rotation – manual rotation that keeps old,
but not expired keys that are still in use. Otherwise, killing old keys would
cause simultaneous logout for all sessions. Kid allows verifier to use key
specified in token header.

## Grading

There is no secrets storage, so credentials are taken from .env (see
.env.example).

```sh
docker compose up -d --wait
<scripts>
```

...or with connection url (check DB_URL, BROKER_URL, REDIS_URL, and other examples in .env.example)

```sh
# one-time pair of RS256 for the run; PEM goes to base64 so that multi-line doesn't go away
node -e 'const {generateKeyPairSync}=require("node:crypto");
const k=generateKeyPairSync("ec",{namedCurve:"P-256",
  privateKeyEncoding:{type:"pkcs8",format:"pem"},
  publicKeyEncoding:{type:"spki",format:"pem"}});
const fs=require("node:fs");
fs.writeFileSync("/tmp/priv.b64",Buffer.from(k.privateKey).toString("base64"));
fs.writeFileSync("/tmp/pub.b64",Buffer.from(k.publicKey).toString("base64"));'
export DB_URL=...
export BROKER_URL=...
export REDIS_URL=...
export REDIS_JOBS_URL=...
export SKIP_VAULT=1
export JWT_KID=grader
export JWT_PRIVATE_KEY="$(cat /tmp/priv.b64)"
export JWT_PUBLIC_KEY="$(cat /tmp/pub.b64)"
export REFRESH_TOKEN_PEPPER=grader-pepper
docker compose up -d --wait
<script>
```
