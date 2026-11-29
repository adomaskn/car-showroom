import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';

const api = '/api/model-pipelines';
const mib = 1024 * 1024;
const modelLimit = 40 * mib;
const wheelLimit = 48 * mib;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const terminal = new Set(['completed', 'failed', 'cancelled']);
const patterns = new Set(['checkerboard', 'stripes', 'grid', 'dots', 'hexagons', 'waves', 'noise']);
const wheelFiles = {
  'vehicle.zip': ['application/zip', wheelLimit],
  'project.json': ['application/json', 2 * mib],
  'design.zip': ['application/zip', wheelLimit],
  'fitted.glb': ['model/gltf-binary', modelLimit]
};

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readBytes(stream, limit, advertisedLength) {
  if (Number(advertisedLength) > limit) throw error(413, 'File exceeds the upload or download limit.');
  const chunks = [];
  let size = 0;
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw error(413, 'File exceeds the upload or download limit.');
    chunks.push(chunk);
  }
  if (!size) throw error(400, 'File is empty.');
  return Buffer.concat(chunks);
}

async function stageVideo(req, target) {
  const limit = 250 * mib;
  if (Number(req.headers['content-length']) > limit) throw error(413, 'Video exceeds 250 MB.');
  const file = await fs.open(target, 'wx');
  try {
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) throw error(413, 'Video exceeds 250 MB.');
      await file.writeFile(chunk);
    }
    if (!size) throw error(400, 'Video is empty.');
  } finally {
    await file.close();
  }
}

function assertGlb(data, status) {
  if (data.length < 20 || data.toString('ascii', 0, 4) !== 'glTF' || data.readUInt32LE(4) !== 2 ||
      data.readUInt32LE(8) !== data.length || data.readUInt32LE(16) !== 0x4e4f534a ||
      data.readUInt32LE(12) > data.length - 20) {
    throw error(status, 'Expected a valid GLB 2.0 file.');
  }
  try {
    const gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)));
    if (!gltf.meshes?.length || ['buffers', 'images'].some((key) => gltf[key]?.some((item) => item.uri))) {
      throw new Error('Missing mesh or external resources');
    }
    return gltf;
  } catch {
    throw error(status, 'GLB must contain a mesh and embed its buffers and images.');
  }
}

async function workerResponse(base, route, options = {}, timeout = 120_000) {
  let response;
  try {
    response = await fetch(new URL(route, base), {
      ...options, redirect: 'error', signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw error(503, 'The generation worker is offline or did not respond.');
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const detail = payload?.detail;
    if (response.status < 500 && typeof detail?.message === 'string') {
      throw error(response.status, [detail.code, detail.message].filter(Boolean).join(' — '));
    }
    throw error(response.status >= 500 ? 503 : response.status, 'The worker could not complete the request.');
  }
  return response;
}

function sendBytes(res, data, mimeType) {
  res.writeHead(200, {
    'Content-Type': mimeType,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(data);
}

export function createModelPipelines({ projectRoot, dataDir, cameraAvailable, sendJson, storeModel, hasModel, getModelHash }) {
  const settingPath = (key) => process.env[key]?.trim() ? path.resolve(projectRoot, process.env[key].trim()) : '';
  const root = settingPath('MODEL_PIPELINE_DATA_DIR') || path.join(dataDir, 'model-pipelines');
  const scannerUrl = process.env.SCANNER_API_URL?.trim();
  const scannerUploads = settingPath('SCANNER_UPLOAD_DIR');
  const blueprintUrl = process.env.BLUEPRINT_API_URL?.trim();
  const textureCli = settingPath('TEXTURE_MESH_CLI');
  const wheelDist = settingPath('WHEEL_STUDIO_DIST');
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim();
  const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  const auth = supabaseUrl && supabaseKey && createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const local = process.env.MODEL_PIPELINE_LOCAL === 'true' && !supabaseUrl && !supabaseKey;
  const runningTextures = new Set();
  let healthCheck;
  let healthExpires = 0;
  let scannerReady = false;
  let scannerCheck;
  let scannerExpires = 0;

  const studioReady = () => Boolean(wheelDist && existsSync(path.join(wheelDist, 'wheel-studio-client.js')) &&
    existsSync(path.join(wheelDist, 'index.html')));

  async function readHealth(base, route, timeout = 3500) {
    try {
      return await (await workerResponse(base, route, {}, timeout)).json();
    } catch {
      return {};
    }
  }

  async function capabilities() {
    if (!auth && !local) return { online: true, video: false, photos: false, blueprint: false, texture: false, wheels: false, camera: false };
    if (scannerUrl && scannerUploads && !scannerCheck && Date.now() >= scannerExpires) {
      // Scanner preflight starts several executables. Refresh it independently of the browser health request.
      scannerCheck = readHealth(scannerUrl, '/health', 80_000).then((scanner) => {
        scannerReady = scanner.status === 'ok';
        scannerExpires = Date.now() + 10_000;
      }).finally(() => {
        scannerCheck = null;
      });
    }
    if (Date.now() > healthExpires || !healthCheck) {
      healthExpires = Date.now() + 8000;
      healthCheck = (blueprintUrl ? readHealth(blueprintUrl, '/healthz') : Promise.resolve({})).then((blueprint) => {
        const blueprintReady = blueprint.worker === 'available' && blueprint.blender === 'available';
        return {
          online: true,
          blueprint: blueprintReady,
          photos: blueprintReady && blueprint.meshroom === 'available',
          texture: Boolean(textureCli && existsSync(textureCli)),
          wheels: studioReady(),
          camera: local && cameraAvailable
        };
      });
    }
    return { ...await healthCheck, video: scannerReady };
  }

  async function owner(req) {
    if (local) return 'local';
    if (!auth) throw error(503, 'Model generation is not configured.');
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw error(401, 'Sign in to use model generation.');
    const { data, error: authError } = await auth.auth.getUser(token);
    if (authError || !uuid.test(data.user?.id)) throw error(401, 'Sign in to use model generation.');
    return data.user.id;
  }

  const workspace = (id) => path.join(root, 'jobs', id);
  const jobFile = (id) => path.join(workspace(id), 'job.json');
  async function writeJob(job) {
    const temporary = path.join(workspace(job.id), randomUUID() + '.json.tmp');
    await fs.writeFile(temporary, JSON.stringify(job));
    await fs.rename(temporary, jobFile(job.id));
  }

  function runTexture(job, input, pattern) {
    execFile(textureCli, ['apply', input, '--output-dir', workspace(job.id), '--pattern', pattern,
      '--resolution', '1024'], { cwd: workspace(job.id), timeout: 300_000, windowsHide: true, maxBuffer: 65536 },
    async (failure, stdout, stderr) => {
      try {
        await fs.writeFile(path.join(workspace(job.id), 'texture.log'), [stdout, stderr].filter(Boolean).join('\n'));
        await writeJob({ ...job, status: failure ? 'failed' : 'completed',
          error: failure ? 'TEXTURE_PROCESS_FAILED' : undefined });
        if (failure) console.error('[model-pipelines] Texture failed', job.id, failure.code);
      } catch (writeError) {
        console.error('[model-pipelines] Could not save texture status', job.id, writeError);
      } finally {
        await fs.rm(input, { force: true }).catch(() => {});
        runningTextures.delete(job.id);
      }
    });
  }

  async function createJob(req, user, kind, options) {
    const ready = await capabilities();
    if (!['video', 'photos', 'blueprint', 'texture'].includes(kind)) throw error(404, 'Unknown pipeline.');
    if (!ready[kind]) throw error(503, 'This generation worker is unavailable.');
    const id = randomUUID();
    const name = options.get('name')?.trim().slice(0, 80) || { video: 'Video scan', photos: 'Photo scan',
      blueprint: 'Blueprint model', texture: 'Textured model' }[kind];
    const job = { id, owner: user, kind, name, status: 'queued' };
    let videoFile;
    let submitted = false;
    await fs.mkdir(workspace(id), { recursive: true });
    try {
      if (kind === 'video') {
        const extension = options.get('extension');
        const captureMode = options.get('capture') || 'orbit';
        if (!['mp4', 'mov', 'm4v'].includes(extension) || !['orbit', 'turntable'].includes(captureMode)) {
          throw error(400, 'Use an MP4, MOV or M4V video and choose orbit or turntable capture.');
        }
        await fs.mkdir(scannerUploads, { recursive: true });
        videoFile = path.join(scannerUploads, `${id}.${extension}`);
        await stageVideo(req, videoFile);
        const response = await workerResponse(scannerUrl, '/api/v1/jobs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ video_path: videoFile, capture_mode: captureMode, quality: 'preview' })
        }, 80_000);
        submitted = true;
        job.workerId = (await response.json()).id;
      } else if (kind === 'texture') {
        const pattern = options.get('pattern') || 'checkerboard';
        if (!patterns.has(pattern)) throw error(400, 'Choose a built-in texture pattern.');
        const data = await readBytes(req, modelLimit, req.headers['content-length']);
        assertGlb(data, 400);
        if (runningTextures.size) throw error(409, 'A texture job is already running. Try again when it finishes.');
        const input = path.join(workspace(id), 'input.glb');
        await fs.writeFile(input, data);
        if (runningTextures.size) throw error(409, 'A texture job is already running. Try again when it finishes.');
        runningTextures.add(id);
        job.status = 'running';
        try {
          await writeJob(job);
          runTexture(job, input, pattern);
        } catch (failure) {
          runningTextures.delete(id);
          throw failure;
        }
        return jobView(job);
      } else {
        const data = await readBytes(req, (kind === 'photos' ? 51 : 50) * mib, req.headers['content-length']);
        let submission;
        if (kind === 'photos') {
          if (!req.headers['content-type']?.startsWith('multipart/form-data;')) {
            throw error(415, 'Send a multipart photo upload.');
          }
          submission = { headers: { 'Content-Type': req.headers['content-type'] }, body: data };
        } else {
          const form = new FormData();
          form.append('file', new Blob([data], { type: 'application/zip' }), 'blueprint.zip');
          submission = { body: form };
        }
        const response = await workerResponse(blueprintUrl, kind === 'photos' ? '/v1/photo-jobs' : '/v1/jobs', {
          method: 'POST', ...submission
        });
        submitted = true;
        job.workerId = (await response.json()).id;
      }
      if (!uuid.test(job.workerId)) throw error(502, 'The worker returned an invalid job identifier.');
      await writeJob(job);
      return jobView(job);
    } catch (failure) {
      if (videoFile && !submitted && failure.status < 500) await fs.rm(videoFile, { force: true });
      if (kind === 'texture') await fs.rm(path.join(workspace(id), 'input.glb'), { force: true });
      await fs.rmdir(workspace(id)).catch(() => {});
      throw failure;
    }
  }

  function jobView(job, state = job) {
    const status = terminal.has(state.status) || state.status === 'queued' ? state.status : 'running';
    const hasWheelPackage = job.kind === 'blueprint' && state.artifacts?.includes('wheel-package.zip') === true;
    return { id: job.id, kind: job.kind, name: job.name, status, stage: state.stage,
      progress: state.progress, error: state.error_code || state.error?.code || state.error, hasWheelPackage };
  }

  async function loadJob(id, user) {
    const job = await fs.readFile(jobFile(id), 'utf8').then(JSON.parse).catch((failure) => {
      if (failure.code === 'ENOENT') throw error(404, 'Job not found.');
      throw failure;
    });
    if (job.owner !== user) throw error(404, 'Job not found.');
    return job;
  }

  function workerJob(job) {
    return job.kind === 'video'
      ? [scannerUrl, `/api/v1/jobs/${job.workerId}`]
      : [blueprintUrl, `/v1/jobs/${job.workerId}`];
  }

  async function status(job) {
    if (job.kind === 'texture') {
      if (job.status === 'running' && !runningTextures.has(job.id)) {
        const latest = await loadJob(job.id, job.owner);
        return latest.status === 'running'
          ? jobView(job, { status: 'failed', error: 'TEXTURE_INTERRUPTED' })
          : jobView(latest);
      }
      return jobView(job);
    }
    const response = await workerResponse(...workerJob(job), {}, 10000);
    return jobView(job, await response.json());
  }

  async function artifact(job, name) {
    const current = await status(job);
    if (current.status !== 'completed') throw error(409, 'The model is not ready.');
    if (name === 'wheel-package.zip' && !current.hasWheelPackage) throw error(404, 'Wheel handoff not found.');
    const limit = name === 'model.glb' ? modelLimit : wheelLimit;
    let data;
    if (job.kind === 'texture') {
      const file = path.join(workspace(job.id), 'textured.glb');
      if ((await fs.stat(file)).size > limit) throw error(413, 'Generated model exceeds 40 MB.');
      data = await fs.readFile(file);
    } else {
      const [base, route] = workerJob(job);
      const response = await workerResponse(base, `${route}/artifacts/${name}`);
      const stream = Readable.fromWeb(response.body);
      try {
        data = await readBytes(stream, limit, response.headers.get('content-length'));
      } finally {
        stream.destroy();
      }
    }
    if (name === 'model.glb') assertGlb(data, 422);
    return data;
  }

  const wheelFolder = (id) => path.join(root, 'wheels', id);
  async function removeWheelFiles(id) {
    if (!uuid.test(id)) return;
    const folder = wheelFolder(id);
    await Promise.all(Object.keys(wheelFiles).map((file) => fs.rm(path.join(folder, file), { force: true })));
    await fs.rmdir(folder).catch((failure) => {
      if (failure.code !== 'ENOENT') throw failure;
    });
  }
  async function saveWheel(id, file, data) {
    const folder = wheelFolder(id);
    await fs.mkdir(folder, { recursive: true });
    const temporary = path.join(folder, randomUUID() + '.tmp');
    try {
      await fs.writeFile(temporary, data);
      await fs.rename(temporary, path.join(folder, file));
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  async function publishLocal(job) {
    const existing = await hasModel(job.id);
    if (existing) return existing;
    const data = await artifact(job, 'model.glb');
    if ((await status(job)).hasWheelPackage) {
      await saveWheel(job.id, 'vehicle.zip', await artifact(job, 'wheel-package.zip'));
    }
    return storeModel({ id: job.id, fileName: `${job.kind}-model.glb`, data, name: job.name, source: job.kind });
  }

  async function handle(req, res, url) {
    const pathname = url.pathname;
    if (!pathname.startsWith(api + '/')) return false;
    try {
      const route = pathname.slice(api.length + 1).split('/');
      if (route.length === 1 && route[0] === 'capabilities' && req.method === 'GET') {
        sendJson(res, 200, await capabilities());
        return true;
      }
      const user = await owner(req);
      const [group, id, action] = route;
      if (group === 'jobs' && route.length === 2 && req.method === 'POST') {
        sendJson(res, 202, await createJob(req, user, id, url.searchParams));
      } else if (group === 'jobs' && uuid.test(id) && route.length <= 3) {
        const job = await loadJob(id, user);
        if (!action && req.method === 'GET') {
          sendJson(res, 200, await status(job));
        } else if (req.method === 'GET' && ['model.glb', 'wheel-package.zip'].includes(action)) {
          sendBytes(res, await artifact(job, action), action.endsWith('.glb') ? 'model/gltf-binary' : 'application/zip');
        } else if (req.method === 'POST' && action === 'publish' && user === 'local') {
          sendJson(res, 201, { model: await publishLocal(job) });
        } else {
          throw error(404, 'Route not found.');
        }
      } else if (group === 'wheels' && route.length === 3 && uuid.test(id) && user === 'local' &&
                 Object.hasOwn(wheelFiles, action) && await hasModel(id)) {
        const [mimeType, limit] = wheelFiles[action];
        const assetPath = path.join(wheelFolder(id), action);
        if (req.method === 'GET') {
          const data = await fs.readFile(assetPath).catch((failure) => {
            if (failure.code === 'ENOENT') throw error(404, 'Wheel artifact not found.');
            throw failure;
          });
          sendBytes(res, data, mimeType);
        } else if (req.method === 'HEAD') {
          const info = await fs.stat(assetPath).catch((failure) => {
            if (failure.code === 'ENOENT') throw error(404, 'Wheel artifact not found.');
            throw failure;
          });
          res.writeHead(200, { 'Content-Type': mimeType, 'Content-Length': info.size, 'Cache-Control': 'no-store' });
          res.end();
        } else if (req.method === 'PUT' && action !== 'vehicle.zip') {
          const data = await readBytes(req, limit, req.headers['content-length']);
          if (action === 'fitted.glb') {
            const gltf = assertGlb(data, 422);
            const marker = gltf.nodes?.find(node => node.extras?.wheel_fit_version === 1)?.extras;
            if (!marker || marker.source_model_sha256 !== await getModelHash(id)) {
              throw error(422, 'Fitted wheels belong to a different vehicle.');
            }
          }
          await saveWheel(id, action, data);
          sendJson(res, 200, { saved: true });
        } else {
          throw error(404, 'Route not found.');
        }
      } else {
        throw error(404, 'Route not found.');
      }
    } catch (failure) {
      if (!failure.status) console.error('[model-pipelines]', failure);
      sendJson(res, failure.status || 500, { error: failure.status ? failure.message : 'Model service failed.' });
    }
    return true;
  }

  return { handle, wheelDist, studioReady, removeWheelFiles };
}
