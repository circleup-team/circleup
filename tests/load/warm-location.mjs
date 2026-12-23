import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { validateFixtures } from './location-fixtures.mjs';

// Disposable test stack only. Warm the service processes before starting k6.
const owners = validateFixtures(JSON.parse(await readFile(process.env.OWNERS_FILE, 'utf8')),
  process.env.GROUP_ID, process.env.VIEWER_TOKEN);
for (let round = 1; round <= 3; round++) {
  let accepted = 0;
  for (let offset = 0; offset < owners.length; offset += 6) {
    await Promise.all(owners.slice(offset, offset + 6).map(async ({shareId, token}) => {
      const url = 'https://localhost:19443/api/v1/location/shares/' + shareId + '/position';
      const response = await fetch(url, {
        method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({lat: 2, lng: 3}),
      });
      if (response.status !== 200 || (await response.json()).accepted !== true) {
        throw new Error('Warm-up position rejected, status ' + response.status);
      }
      accepted++;
    }));
  }
  console.log('Warm-up round', round, 'accepted', accepted);
  await pause(3000);
}
