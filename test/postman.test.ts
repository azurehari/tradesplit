import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { buildApp } from '../src/app.js';

interface CollectionRequest {
  name: string;
  request: {
    method: 'GET' | 'POST';
    url: string;
    header: { key: string; value: string }[];
    body?: { raw: string };
  };
  event: { listen: string; script: { exec: string[] } }[];
}

// Exercise the checked-in request bodies and test scripts without requiring Postman.
// This adapter implements only the small pm API surface used by this collection.
for (const precision of [0, 3, 7]) {
  test(`Postman collection requests and assertions pass at precision ${precision}`, async (t) => {
    const collection = JSON.parse(
      await readFile(new URL('../postman/Ionixx.postman_collection.json', import.meta.url), 'utf8'),
    ) as {
      variable: { key: string; value: string }[];
      item: { item: CollectionRequest[] }[];
    };
    const app = buildApp({ logger: false, shareDecimalPlaces: precision });
    t.after(() => app.close());
    const variables = new Map(collection.variable.map((v) => [v.key, v.value]));
    let executed = 0;
    for (const folder of collection.item) {
      for (const item of folder.item) {
        const local = new Map<string, string>();
        const pm = {
          collectionVariables: {
            get: (key: string) => variables.get(key),
            set: (key: string, value: string) => variables.set(key, value),
          },
          variables: { set: (key: string, value: string) => local.set(key, value) },
          test: (name: string, assertion: () => void) => {
            assert.doesNotThrow(assertion, `${item.name}: ${name}`);
            executed++;
          },
        };
        const run = (listen: string, context: object) => {
          for (const event of item.event.filter((e) => e.listen === listen)) {
            new Script(event.script.exec.join('\n')).runInNewContext(context, { timeout: 1000 });
          }
        };
        run('prerequest', { pm });
        const resolve = (value: string) =>
          value.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
            const resolved = local.get(key) ?? variables.get(key);
            assert.notEqual(resolved, undefined, `Undefined Postman variable: ${key}`);
            return resolved!;
          });
        const url = new URL(resolve(item.request.url));
        const response = await app.inject({
          method: item.request.method,
          url: url.pathname + url.search,
          headers: Object.fromEntries(item.request.header.map((h) => [h.key, resolve(h.value)])),
          ...(item.request.body ? { payload: resolve(item.request.body.raw) } : {}),
        });
        run('test', {
          pm: {
            ...pm,
            response: {
              json: () => response.json(),
              headers: { get: (name: string) => response.headers[name.toLowerCase()] },
              to: { have: { status: (code: number) => assert.equal(response.statusCode, code) } },
            },
          },
        });
      }
    }
    assert(executed >= 60);
    assert.equal((await app.inject({ url: '/orders' })).json().total, 5);
  });
}
