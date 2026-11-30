# S3, CDN

## Demo #1 (upload)

How to start:

```sh
docker compose up -d garage --wait
docker compose up -d backend --wait
docker compose exec -T backend pnpm demo:upload
docker compose down -v
```

Expected output:

```sh
intent=201
key-from-server=1
commit=200
commit-without-bytes=400
tampered=403
```

## Demo #1 (cdn)

How to start:

```sh
docker compose up -d garage --wait
docker compose exec -T garage /garage bucket website --allow <bucket>
docker compose up -d cdn --wait
docker compose up -d backend --wait
docker compose exec -T backend pnpm demo:cdn
docker compose down -v
```

Expected output:

```sh
direct=403
edge-miss=200
edge-hit=200
cache-hit=1
```
