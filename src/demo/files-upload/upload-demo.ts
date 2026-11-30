import { execSync } from 'node:child_process';
import '@dotenvx/dotenvx/config';
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';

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

const emptyCommit = await fetch(
  `http://localhost:3000/listings/${LISTING}/assets`,
  {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Cookie: login.headers.getSetCookie().join('; '),
    },
    body: JSON.stringify({
      key: intentResult.key,
    }),
  },
);

const tampered = await fetch(intentResult.url.replace(LISTING, randomUUID()), {
  method: 'PUT',
  headers: {
    'Content-Type': 'image/png',
  },
  body: readFileSync(filePath),
});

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
console.log(`🚀 -> commitRes:`, commitRes);

console.log(`intent=${intent.status}`); // 200
console.log(
  `key-from-server=${intentResult.key !== basename(filePath, extname(filePath)) ? 1 : 0}`,
); // 1
// console.log(`api-alive=${}`) // 0
// console.log(`put-offline=${}`) // 200
console.log(`commit=${commit.status}`); // 200
console.log(`commit-without-bytes=${emptyCommit.status}`); // 400
console.log(`tampered=${tampered.status}`); // 403
// console.log(`expired=${}`) // 403

process.exit(0);
