import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createModelPipelines } from './model-pipelines.js';

async function listen(t, handler) {
  const server = http.createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}

async function bytes(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function setEnv(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const oldValue = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (oldValue === undefined) delete process.env[key];
      else process.env[key] = oldValue;
    });
  }
}

test('gateway stages video, forwards photo and blueprint requests, and publishes a job once', async (t) => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'showroom-gateway-'));
  t.after(() => fs.rm(runtime, { recursive: true, force: true }));
  const glb = await fs.readFile(new URL('../public/models/cars/car.glb', import.meta.url));
  const originalHash = createHash('sha256').update(glb).digest('hex');
  const upstreamId = randomUUID();
  const requests = [];
  const wheelPackage = Buffer.from('wheel fixture');
  const workerUrl = await listen(t, async (req, res) => {
    const route = req.url;
    if (route === '/health') return json(res, 200, { status: 'ok' });
    if (route === '/healthz') return json(res, 200, { blender: 'available', meshroom: 'available', worker: 'available' });
    if (req.method === 'POST') {
      requests.push({ route, data: await bytes(req), type: req.headers['content-type'] });
      return json(res, 202, { id: upstreamId, status: 'queued' });
    }
    if (route.endsWith('/model.glb')) return res.end(glb);
    if (route.endsWith('/wheel-package.zip')) return res.end(wheelPackage);
    return json(res, 200, { id: upstreamId, status: 'completed', artifacts: ['model.glb', 'wheel-package.zip'] });
  });
  const env = {
    VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', MODEL_PIPELINE_LOCAL: 'true',
    MODEL_PIPELINE_DATA_DIR: runtime, SCANNER_API_URL: workerUrl, BLUEPRINT_API_URL: workerUrl,
    SCANNER_UPLOAD_DIR: path.join(runtime, 'staged'), TEXTURE_MESH_CLI: '', WHEEL_STUDIO_DIST: ''
  };
  setEnv(t, env);
  const models = new Map();
  const { handle } = createModelPipelines({
    projectRoot: runtime, dataDir: runtime, cameraAvailable: false, sendJson: json,
    hasModel: (id) => models.get(id),
    getModelHash: () => originalHash,
    storeModel: ({ data, ...model }) => {
      assert.deepEqual(data, glb);
      models.set(model.id, model);
      return model;
    }
  });
  const gatewayUrl = await listen(t, (req, res) => handle(req, res, new URL(req.url, 'http://localhost')));
  const call = (route, options) => fetch(`${gatewayUrl}/api/model-pipelines/${route}`, options);

  let readiness = await call('capabilities').then((response) => response.json());
  for (let attempt = 0; !readiness.video && attempt < 10; attempt += 1) {
    await wait(20);
    readiness = await call('capabilities').then((response) => response.json());
  }
  assert.equal(readiness.video, true);
  assert.equal(readiness.photos, true);
  assert.equal(readiness.blueprint, true);
  assert.equal(readiness.texture, false);

  const video = await call('jobs/video?extension=mov&capture=orbit', { method: 'POST', body: 'uploaded video' });
  assert.equal(video.status, 202, await video.clone().text());
  const videoJob = await video.json();
  const scannerJob = JSON.parse(requests[0].data);
  assert.equal(requests[0].route, '/api/v1/jobs');
  assert.equal(scannerJob.capture_mode, 'orbit');
  assert.equal(path.dirname(scannerJob.video_path), env.SCANNER_UPLOAD_DIR);
  assert.equal(await fs.readFile(scannerJob.video_path, 'utf8'), 'uploaded video');
  assert.equal((await call(`jobs/${videoJob.id}`).then((response) => response.json())).hasWheelPackage, false);

  const form = new FormData();
  form.append('photos', new Blob(['first photo']), 'first.jpg');
  assert.equal((await call('jobs/photos', { method: 'POST', body: form })).status, 202);
  assert.equal(requests[1].route, '/v1/photo-jobs');
  assert.match(requests[1].type, /^multipart\/form-data; boundary=/);
  assert.match(requests[1].data.toString(), /first photo/);

  const packageResponse = await call('jobs/blueprint?name=Fixture%20Car', { method: 'POST', body: 'blueprint fixture' });
  assert.equal(packageResponse.status, 202);
  const job = await packageResponse.json();
  assert.equal(requests[2].route, '/v1/jobs');
  assert.match(requests[2].data.toString(), /blueprint\.zip/);
  assert.equal((await call(`jobs/${job.id}`).then((response) => response.json())).hasWheelPackage, true);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const published = await call(`jobs/${job.id}/publish`, { method: 'POST' });
    assert.equal(published.status, 201, await published.clone().text());
    assert.equal((await published.json()).model.id, job.id);
  }
  assert.equal(models.size, 1);
  assert.deepEqual(Buffer.from(await call(`wheels/${job.id}/vehicle.zip`).then((response) => response.arrayBuffer())), wheelPackage);
  assert.equal((await call(`wheels/${job.id}/project.json`, { method: 'PUT', body: '{"project":true}' })).status, 200);
  assert.deepEqual(await call(`wheels/${job.id}/project.json`).then((response) => response.json()), { project: true });
  const variant = `wheels/${job.id}/fitted.glb`;
  assert.equal((await call(variant, { method: 'HEAD' })).status, 404);
  assert.equal((await call(variant, { method: 'PUT', body: glb })).status, 422);
  const chunk = JSON.stringify({ meshes: [{}], nodes: [
    { extras: { wheel_fit_version: 1, source_model_sha256: originalHash } }
  ] });
  const body = Buffer.from(chunk.padEnd(Math.ceil(chunk.length / 4) * 4));
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + body.length, 8);
  header.writeUInt32LE(body.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const fitted = Buffer.concat([header, body]);
  assert.equal((await call(variant, { method: 'PUT', body: fitted })).status, 200);
  assert.equal((await call(variant, { method: 'HEAD' })).headers.get('content-length'), String(fitted.length));
  assert.deepEqual(Buffer.from(await call(variant).then(response => response.arrayBuffer())), fitted);
});

test('cloud job routes require a verified account and isolate job IDs by owner', async (t) => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'showroom-auth-'));
  t.after(() => fs.rm(runtime, { recursive: true, force: true }));
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const workerId = randomUUID();
  const serviceUrl = await listen(t, async (req, res) => {
    if (req.url === '/auth/v1/user') {
      const id = { 'Bearer owner-token': ownerId, 'Bearer other-token': otherId }[req.headers.authorization];
      return id ? json(res, 200, { id }) : json(res, 401, { message: 'Invalid token' });
    }
    if (req.url === '/healthz') return json(res, 200, { blender: 'available', worker: 'available' });
    if (req.method === 'POST') {
      await bytes(req);
      return json(res, 202, { id: workerId });
    }
    return json(res, 200, { id: workerId, status: 'queued' });
  });
  setEnv(t, {
    VITE_SUPABASE_URL: serviceUrl, VITE_SUPABASE_ANON_KEY: 'test-key', MODEL_PIPELINE_LOCAL: 'true',
    MODEL_PIPELINE_DATA_DIR: runtime, SCANNER_API_URL: '', BLUEPRINT_API_URL: serviceUrl
  });
  const { handle } = createModelPipelines({ projectRoot: runtime, dataDir: runtime, sendJson: json });
  const gatewayUrl = await listen(t, (req, res) => handle(req, res, new URL(req.url, 'http://localhost')));
  const call = (route, options) => fetch(`${gatewayUrl}/api/model-pipelines/${route}`, options);
  const submit = (token) => call('jobs/blueprint', {
    method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: 'fixture'
  });
  assert.equal((await submit()).status, 401);
  assert.equal((await submit('invalid-token')).status, 401);
  const accepted = await submit('owner-token');
  assert.equal(accepted.status, 202, await accepted.clone().text());
  const job = await accepted.json();
  assert.equal((await call(`jobs/${job.id}`, { headers: { Authorization: 'Bearer other-token' } })).status, 404);
  assert.equal((await call(`jobs/${job.id}`, { headers: { Authorization: 'Bearer owner-token' } })).status, 200);
});
