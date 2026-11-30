import { execSync } from 'node:child_process';
import '@dotenvx/dotenvx/config';
import { readFileSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { resolve } from 'node:path';

import { dataSource } from '../../data-source.js';
import { User } from '../../entities/user.entity.js';

const LISTING = '01a19801-2d38-73b5-9312-0d738bd16be4';

const db = await dataSource.initialize();
console.log('Seeding...');
const output = execSync('pnpm seed --listings=1 --orders=0 --progress=false');
console.log(output.toString('utf8'));

const customer = await db
  .getRepository(User)
  .findOneBy({ userId: '01a191ce-5236-728b-a164-31384e5163a9' });

if (!customer) throw new Error('User not found');

const login = await fetch(`http://localhost:3000/auth/login`, {
  method: 'POST',
  body: JSON.stringify({ email: customer.email }),
  headers: {
    'Content-Type': 'application/json',
  },
});

const filePath = resolve(import.meta.dirname, './mock_file.png');

const intent = await fetch(
  `http://localhost:3000/listings/${LISTING}/assets/upload`,
  {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: login.headers.getSetCookie().join('; '),
    },
    body: JSON.stringify({
      contentType: 'image/png',
      size: statSync(filePath).size,
    }),
  },
);
const intentResult = (await intent.json()).data;

if (!intentResult.url) throw new Error('Intent did not return any url');

await fetch(intentResult.url, {
  method: 'PUT',
  headers: {
    'Content-Type': 'image/png',
  },
  body: readFileSync(filePath),
});

const commit = await fetch(`http://localhost:3000/listings/${LISTING}/assets`, {
  method: 'PUT',
  headers: {
    'Content-Type': 'application/json',
    Cookie: login.headers.getSetCookie().join('; '),
  },
  body: JSON.stringify({
    key: intentResult.key,
  }),
});
const commitRes = (await commit.json()).data;

const u = new URL(commitRes.url);
const direct = await new Promise<{ status: number; headers: Headers }>(
  (resolve, reject) => {
    const req = request(
      {
        hostname: u.hostname,
        port: 20402,
        path: u.pathname.replace('/cdn', ''),
        method: 'GET',
        headers: { host: 'store-private.web.garage.localhost' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          // const body = Buffer.concat(chunks).toString('utf8');
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers))
            if (typeof v === 'string') h.set(k, v);
          resolve({ status: res.statusCode ?? 0, headers: h });
        });
      },
    );
    req.on('error', reject);
    req.end();
  },
);

const getImgMiss = await fetch(commitRes.url);
const getImgMissHeader = getImgMiss.headers.get('X-Cache-Status');
console.log(`getImgMissHeader:`, getImgMissHeader);

const getImgHit = await fetch(commitRes.url);
const getImgHitHeader = getImgHit.headers.get('X-Cache-Status');
console.log(`getImgHitHeader:`, getImgHitHeader);

console.log(`direct=${direct.status}`); // 403
console.log(`edge-miss=${getImgMiss.status}`); // 200
console.log(`edge-hit=${getImgHit.status}`); // 200
console.log(`cache-hit=${getImgHitHeader === 'HIT' ? 1 : 0}`); // 1
// console.log(`new-name=${}`); // 1
// console.log(`new-url=${}`); // 200
// console.log(`content-changed=${}`); // 1

process.exit(0);
