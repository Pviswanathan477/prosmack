// Run with node --import tsx --test server/remoteStore.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { deflateSync } from 'node:zlib';

const password = randomUUID();
const source = new URL('../server.ts', import.meta.url).href;

// A separate process and temporary disk for each Vercel instance, including
// a fresh copy of the module-level caches and the session signing key.
async function instance(t: TestContext, redisUrl = '') {
  const cwd = await mkdtemp(path.join(tmpdir(), 'prosmack-instance-'));
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', `
    const { createApp } = await import(${JSON.stringify(source)});
    const server = createApp().listen(0, '127.0.0.1', () => process.send(server.address().port));
  `], {
    cwd, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: {
      ...process.env, TMPDIR: cwd, VERCEL: '1', SESSION_SECRET: '',
      KV_REST_API_URL: redisUrl, KV_REST_API_TOKEN: 'fixture-only',
      UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
      PROSMACK_DEVELOPER_PASSCODE: password, PROSMACK_EMPLOYEE_PASSCODE: password,
    },
  });
  let stderr = '';
  child.stderr?.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await rm(cwd, { recursive: true, force: true });
  });
  const [port] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => { throw new Error('Test instance exited: ' + stderr); }),
  ]);
  return async (route: string, method = 'GET', body?: unknown, token?: string) => {
    const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
}

// Redis REST fixture with controllable failures and a barrier to force two
// requests to read the same version. No external service or credentials needed.
async function redisFixture(t: TestContext) {
  const keys = new Map<string, string>();
  const faults = { read: false, write: false };
  let pendingRead: (() => void) | undefined;
  let holdTwoReads = false;
  const server = http.createServer(async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    const [op, ...args] = JSON.parse(input);
    let result: unknown;
    if (op === 'MGET') {
      if (faults.read) { res.writeHead(503).end(); return; }
      result = args.map((k: string) => keys.get(k) ?? null);
      if (holdTwoReads) {
        if (pendingRead) {
          holdTwoReads = false;
          pendingRead();
          pendingRead = undefined;
        } else await new Promise<void>(resolve => { pendingRead = resolve; });
      }
    } else if (op === 'SET') {
      if (!keys.has(args[0])) keys.set(args[0], args[1]);
      result = 'OK';
    } else if (op === 'GET') {
      result = keys.get(args[0]) ?? null;
    } else if (op === 'EVAL') {
      const [, , meta, data, expectedVersion, version, payload] = args;
      if (faults.write) { res.end(JSON.stringify({ error: 'write unavailable' })); return; }
      result = 0;
      if ((keys.get(meta) ?? '0') === String(expectedVersion)) {
        keys.set(meta, String(version)); keys.set(data, payload);
        result = 1;
      }
    } else throw new Error('Unexpected Redis command ' + op);
    res.end(JSON.stringify({ result }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address === 'object');
  return { url: `http://127.0.0.1:${address.port}`, keys, faults, raceReads() { holdTwoReads = true; } };
}

const task = (title: string) => ({ title, assignedToId: 'emp-1', dueDate: '2026-12-10' });
async function signIn(api: Awaited<ReturnType<typeof instance>>, loginId = 'dev@prosmack') {
  const res = await api('/auth/login', 'POST', { loginId, password });
  assert.equal(res.status, 200);
  return res.body.token as string;
}

test('a fresh instance sees confirmed assignments and settings, including a different employee session', async t => {
  const store = await redisFixture(t);
  const a = await instance(t, store.url);
  const token = await signIn(a);
  assert.equal((await a('/controls', 'PATCH', { employee: { canSubmitDailyReports: false } }, token)).status, 200);
  const backup = (await a('/workspace/bootstrap', 'GET', undefined, token)).body;
  const created = await a('/tasks', 'POST', task('Deliver artwork'), token);
  assert.equal(created.status, 201);
  const b = await instance(t, store.url);
  const restored = await b('/workspace/hydrate-checkpoint', 'POST', { sealedCheckpoint: backup.sealedCheckpoint });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.restored, false);
  const oldCloud = await a('/workspace/cloud-snapshot', 'GET', undefined, token);
  const autoRestore = await b('/workspace/restore-from-cloud', 'POST', {
    ...oldCloud.body, savedAt: Date.now() + 120_000, tasks: [],
  }, token);
  assert.equal(autoRestore.status, 200);
  assert.equal(autoRestore.body.restored, false);
  const state = await b('/workspace/bootstrap', 'GET', undefined, token);
  assert.equal(state.status, 200);
  assert.equal(state.body.roleControls.employee.canSubmitDailyReports, false);
  assert.equal(state.body.tasks[0].id, created.body.task.id);
  const employee = await signIn(b, 'kavya@prosmack');
  const employeeState = await b('/workspace/bootstrap', 'GET', undefined, employee);
  assert.equal(employeeState.body.tasks[0].id, created.body.task.id);
});

test('missing or unavailable storage cannot acknowledge a write or serve a fresh workspace', async t => {
  const empty = await instance(t);
  assert.equal((await empty('/auth/status')).body.durableStorage, 'ephemeral');
  assert.equal((await empty('/tasks', 'POST', task('Discard'))).status, 503);
  const store = await redisFixture(t);
  const api = await instance(t, store.url);
  const token = await signIn(api);
  store.faults.write = true;
  assert.equal((await api('/tasks', 'POST', task('Unconfirmed'), token)).status, 503);
  store.faults.write = false;
  assert.deepEqual((await api('/tasks', 'GET', undefined, token)).body.tasks, []);
  store.faults.read = true;
  assert.equal((await api('/workspace/bootstrap', 'GET', undefined, token)).status, 503);
  store.faults.read = false;
  store.keys.set('prosmack:crm:savedAt', '15');
  assert.equal((await api('/workspace/bootstrap', 'GET', undefined, token)).status, 503);
});

test('simultaneous writers preserve confirmed work and can retry a conflicting save', async t => {
  const store = await redisFixture(t);
  const a = await instance(t, store.url);
  const b = await instance(t, store.url);
  const token = await signIn(a);
  for (const [label, second] of [['same instance', a], ['different instances', b]] as const) {
    store.raceReads();
    const titles = [label + ' A', label + ' B'];
    const save = (api: typeof a, title: string) => api('/tasks', 'POST', { ...task(title), clientOrProject: 'one project' }, token);
    const results = await Promise.all([save(a, titles[0]), save(second, titles[1])]);
    assert.deepEqual(results.map(x => x.status).sort(), [201, 409]);
    assert.equal((await save(second, titles[results.findIndex(x => x.status === 409)])).status, 201);
    const persisted = (await a('/tasks', 'GET', undefined, token)).body.tasks;
    for (const title of titles) assert.equal(persisted.filter((x: { title: string }) => x.title === title).length, 1);
  }
});

test('reads the previous release’s Redis snapshot and preserves its tasks on the next save', async t => {
  const store = await redisFixture(t);
  const api = await instance(t, store.url);
  const token = await signIn(api);
  const original = (await api('/workspace/cloud-snapshot', 'GET', undefined, token)).body;
  const savedAt = Date.now();
  original.tasks = [{ ...task('Existing assignment'), id: 'prior-task' }];
  const payload = deflateSync(JSON.stringify({ savedAt, state: original })).toString('base64');
  store.keys.set('prosmack:crm:savedAt', String(savedAt));
  store.keys.set('prosmack:crm:data', payload);
  assert.equal((await api('/tasks', 'POST', task('New assignment'), token)).status, 201);
  assert.deepEqual((await api('/tasks', 'GET', undefined, token)).body.tasks.map((x: { title: string }) => x.title), [
    'New assignment', 'Existing assignment',
  ]);
});
