import http from 'node:http';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createModelPipelines } from './model-pipelines.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

loadEnvFile(path.join(projectRoot, '.env'));
loadEnvFile(path.join(projectRoot, '.env.local'));

const dataDir = path.resolve(projectRoot, process.env.MODEL_LIBRARY_DATA_DIR || path.join(__dirname, 'data'));
const dataFile = path.join(dataDir, 'models.json');
const uploadDir = process.env.MODEL_LIBRARY_DATA_DIR
  ? path.join(dataDir, 'uploads')
  : path.join(projectRoot, 'public', 'models', 'uploads');
const distDir = path.join(projectRoot, 'dist');
const blenderObjToGlbScript = path.join(__dirname, 'scripts', 'obj-to-glb.py');
const blenderFramesToPreviewScript = path.join(__dirname, 'scripts', 'frames-to-preview-glb.py');
const blenderFramesToReliefScript = path.join(__dirname, 'scripts', 'frames-to-relief-glb.py');

const appBasePath = '/car-showroom';
const maxUploadBytes = 40 * 1024 * 1024;
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST?.trim() || '127.0.0.1';
const devMode = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
const photogrammetryApiUrl = normalizeOptionalUrl(
  process.env.PHOTOGRAMMETRY_API_URL || process.env.RECONSTRUCTION_API_URL || ''
);
const photogrammetryApiKey = (process.env.PHOTOGRAMMETRY_API_KEY || process.env.RECONSTRUCTION_API_KEY || '').trim();
const photogrammetryRequestTimeoutMs = Math.max(
  30_000,
  Number(process.env.PHOTOGRAMMETRY_TIMEOUT_MS || process.env.RECONSTRUCTION_TIMEOUT_MS || 45 * 60 * 1000)
);
const minPhotogrammetryFrames = Math.max(1, Number(process.env.PHOTOGRAMMETRY_MIN_FRAMES || 12));
const maxPhotogrammetryFrames = Math.max(
  minPhotogrammetryFrames,
  Number(process.env.PHOTOGRAMMETRY_MAX_FRAMES || 36)
);
const maxPhotogrammetryPayloadBytes =
  Math.max(1, Number(process.env.PHOTOGRAMMETRY_MAX_PAYLOAD_MB || 64)) * 1024 * 1024;
const meshroomBatchPath = (process.env.MESHROOM_BATCH_PATH || '').trim().replace(/^["']|["']$/g, '');
const blenderPath = (process.env.BLENDER_PATH || '').trim().replace(/^["']|["']$/g, '');
const configuredPhotogrammetryWorkDir =
  process.env.PHOTOGRAMMETRY_WORK_DIR || path.join('server', 'data', 'photogrammetry-jobs');
const photogrammetryWorkDir = path.resolve(
  path.isAbsolute(configuredPhotogrammetryWorkDir) ? configuredPhotogrammetryWorkDir : path.join(projectRoot, configuredPhotogrammetryWorkDir)
);
const photogrammetryPipeline = (process.env.PHOTOGRAMMETRY_PIPELINE || 'photogrammetryDraft').trim();
const photogrammetryLocalMode = (process.env.PHOTOGRAMMETRY_LOCAL_MODE || 'meshroom').trim().toLowerCase();
const photogrammetryFallbackMode = (process.env.PHOTOGRAMMETRY_FALLBACK_MODE || 'photoRelief')
  .trim()
  .toLowerCase();
const photogrammetryDownscale = String(process.env.PHOTOGRAMMETRY_DOWNSCALE || '4').trim();
const photogrammetryMaxThreads = Math.max(1, Number(process.env.PHOTOGRAMMETRY_MAX_THREADS || 1));
const photogrammetryDescriberTypes = (process.env.PHOTOGRAMMETRY_DESCRIBER_TYPES || 'sift').trim();
const photogrammetryDescriberPreset = (process.env.PHOTOGRAMMETRY_DESCRIBER_PRESET || 'low').trim();
const photogrammetryDescriberQuality = (process.env.PHOTOGRAMMETRY_DESCRIBER_QUALITY || 'low').trim();
const photogrammetryMaxFeatures = Math.max(0, Number(process.env.PHOTOGRAMMETRY_MAX_FEATURES || 6000));
const photogrammetryPreviewFrameCount = Math.max(
  3,
  Math.min(12, Number(process.env.PHOTOGRAMMETRY_PREVIEW_FRAME_COUNT || 7))
);
const photogrammetryReliefGrid = Math.max(16, Math.min(96, Number(process.env.PHOTOGRAMMETRY_RELIEF_GRID || 52)));
const photogrammetryReliefDepth = Math.max(
  0.05,
  Math.min(1.2, Number(process.env.PHOTOGRAMMETRY_RELIEF_DEPTH || 0.34))
);
const photogrammetryDecimateRatio = Math.min(
  1,
  Math.max(0.05, Number(process.env.PHOTOGRAMMETRY_DECIMATE_RATIO || 0.35))
);
const keepPhotogrammetryJobs = ['1', 'true', 'yes'].includes(
  String(process.env.PHOTOGRAMMETRY_KEEP_JOBS || '').trim().toLowerCase()
);
const corsAllowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || process.env.CORS_ALLOWED_ORIGIN || '*')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const mimeByExtension = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.glb', 'model/gltf-binary'],
  ['.html', 'text/html; charset=utf-8'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.mtl', 'text/plain; charset=utf-8'],
  ['.obj', 'text/plain; charset=utf-8'],
  ['.png', 'image/png'],
  ['.ply', 'application/octet-stream'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.zip', 'application/zip']
]);

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function summarizeCommandFailure(output) {
  const trimmed = String(output || '').trim();
  if (!trimmed) return '';

  if (trimmed.includes('The space bounding box is too small')) {
    return 'Meshroom recognized too little usable 3D space. Try a larger textured object, move more slowly, keep it uncropped, and capture more angles.';
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const importantLine = [...lines]
    .reverse()
    .find((line) => /\b(fatal|error|runtimeerror|failed)\b/i.test(line));

  return importantLine || trimmed.slice(-700);
}

function normalizeOptionalUrl(value) {
  const trimmed = String(value || '').trim();
  if (/^https?:\/\/your-[^/]+\.example\b/i.test(trimmed)) {
    return '';
  }

  return trimmed;
}

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) {
    return;
  }

  const raw = readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const equalsIndex = trimmed.indexOf('=');
    if (equalsIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, equalsIndex).trim();
    const quotedValue = trimmed.slice(equalsIndex + 1).trim();
    const value = quotedValue.replace(/^(['"])(.*)\1$/, '$2');

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function getCorsOrigin(req) {
  const requestOrigin = String(req.headers.origin || '').trim();
  if (!requestOrigin) {
    return '';
  }

  if (corsAllowedOrigins.includes('*')) {
    return '*';
  }

  return corsAllowedOrigins.includes(requestOrigin) ? requestOrigin : '';
}

function applyCors(req, res, pathname) {
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/uploads/') && !pathname.startsWith('/wheel-studio/')) {
    return false;
  }

  const corsOrigin = getCorsOrigin(req);
  if (corsOrigin) {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Accept');
  res.setHeader('Access-Control-Max-Age', '86400');
  return true;
}

function normalizePathInside(baseDir, requestPath) {
  const decodedPath = decodeURIComponent(requestPath).replace(/\\/g, '/');
  const relativePath = decodedPath.replace(/^\/+/, '');
  const candidate = path.resolve(baseDir, relativePath);
  const relation = path.relative(baseDir, candidate);
  if (relation.startsWith('..') || path.isAbsolute(relation)) {
    return null;
  }
  return candidate;
}

function deriveModelName(fileName, proposedName) {
  const fallbackName = path.parse(fileName).name.replace(/[-_]+/g, ' ').trim() || 'Uploaded Model';
  const selectedName = (proposedName || fallbackName).trim().replace(/\s+/g, ' ');
  return selectedName.slice(0, 80);
}

function toFileSlug(fileName) {
  const rawBase = path.parse(fileName).name.toLowerCase();
  const sanitized = rawBase.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return sanitized || 'model';
}

function isValidGlbBuffer(buffer) {
  if (!buffer || buffer.length < 12) {
    return false;
  }
  return buffer.readUInt32LE(0) === 0x46546c67;
}

async function ensureStorage() {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.mkdir(photogrammetryWorkDir, { recursive: true });

  try {
    await fs.access(dataFile);
  } catch {
    await fs.writeFile(dataFile, JSON.stringify({ uploads: [] }, null, 2));
  }
}

async function readDatabase() {
  await ensureStorage();
  const raw = await fs.readFile(dataFile, 'utf8');

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.uploads)) {
      return { uploads: [] };
    }
    return parsed;
  } catch {
    return { uploads: [] };
  }
}

async function writeDatabase(database) {
  const temporary = path.join(dataDir, `models-${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(database, null, 2));
    await fs.rename(temporary, dataFile);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

let databaseWrite = Promise.resolve();
function withDatabaseLock(callback) {
  const result = databaseWrite.then(async () => callback(await readDatabase()));
  databaseWrite = result.catch(() => {});
  return result;
}

function readJsonBody(req, byteLimit) {
  return new Promise((resolve, reject) => {
    let done = false;
    let size = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > byteLimit) {
        done = true;
        reject(createHttpError(413, 'Upload payload is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (done) return;
      done = true;

      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = raw ? JSON.parse(raw) : {};
        resolve(parsed);
      } catch {
        reject(createHttpError(400, 'Invalid JSON body.'));
      }
    });

    req.on('error', (error) => {
      if (done) return;
      done = true;
      reject(error);
    });
  });
}

function sendNotFound(res) {
  sendJson(res, 404, { error: 'Not found.' });
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function extractModelIdFromPath(pathname) {
  const match = pathname.match(/^\/api\/models\/([^/]+)$/);
  if (!match) {
    return null;
  }

  return decodeURIComponent(match[1]);
}

function toUploadFilePath(modelPath) {
  if (typeof modelPath !== 'string' || !modelPath.startsWith('/uploads/')) {
    return null;
  }

  const uploadSubpath = modelPath.slice('/uploads/'.length);
  return normalizePathInside(uploadDir, uploadSubpath);
}

async function pathIsFile(candidatePath) {
  if (!candidatePath) {
    return false;
  }

  try {
    const stats = await fs.stat(candidatePath);
    return stats.isFile();
  } catch {
    return false;
  }
}

async function pruneBrokenUploadRecords(database) {
  let changed = false;
  const nextUploads = [];

  for (const record of database.uploads) {
    if (!record || typeof record.id !== 'string' || typeof record.path !== 'string') {
      changed = true;
      continue;
    }

    if (record.path.startsWith('/uploads/')) {
      const filePath = toUploadFilePath(record.path);
      const exists = await pathIsFile(filePath);
      if (!exists) {
        changed = true;
        continue;
      }
    }

    nextUploads.push(record);
  }

  if (changed) {
    database.uploads = nextUploads;
    await writeDatabase(database);
  }

  return database.uploads;
}

async function removeUploadFileWithRetry(filePath) {
  if (!filePath) {
    return { removed: false, skipped: true };
  }

  const retryableErrors = new Set(['EBUSY', 'EPERM', 'EACCES']);
  const maxAttempts = 4;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.unlink(filePath);
      return { removed: true };
    } catch (error) {
      if (error.code === 'ENOENT') {
        return { removed: false, missing: true };
      }

      if (retryableErrors.has(error.code) && attempt < maxAttempts) {
        await sleep(120 * attempt);
        continue;
      }

      return { removed: false, error };
    }
  }

  return { removed: false, error: new Error('Unknown cleanup failure.') };
}

async function removeUploadDirectoryWithRetry(dirPath) {
  if (!dirPath) {
    return { removed: false, skipped: true };
  }

  const relation = path.relative(uploadDir, dirPath);
  if (!relation || relation.startsWith('..') || path.isAbsolute(relation)) {
    return { removed: false, error: new Error('Refused to remove path outside uploads.') };
  }

  const retryableErrors = new Set(['EBUSY', 'EPERM', 'EACCES']);
  const maxAttempts = 4;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.rm(dirPath, { recursive: true, force: true });
      return { removed: true };
    } catch (error) {
      if (retryableErrors.has(error.code) && attempt < maxAttempts) {
        await sleep(120 * attempt);
        continue;
      }

      return { removed: false, error };
    }
  }

  return { removed: false, error: new Error('Unknown cleanup failure.') };
}

async function sendStaticFile(res, absolutePath) {
  let stats;
  try {
    stats = await fs.stat(absolutePath);
  } catch {
    return false;
  }

  if (!stats.isFile()) {
    return false;
  }

  const extension = path.extname(absolutePath).toLowerCase();
  const contentType = mimeByExtension.get(extension) || 'application/octet-stream';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stats.size,
    'Cache-Control': extension === '.glb' ? 'public, max-age=600' : 'public, max-age=60'
  });

  await new Promise((resolve, reject) => {
    const stream = createReadStream(absolutePath);
    stream.on('error', reject);
    stream.on('end', resolve);
    stream.pipe(res);
  });

  return true;
}

async function storeModelBuffer({ id = crypto.randomUUID(), fileName, data, name, uploadedBy = '', source = 'upload' }) {
  const originalFileName = typeof fileName === 'string' ? fileName.trim() : '';
  if (!originalFileName) {
    throw createHttpError(400, 'fileName is required.');
  }

  if (!originalFileName.toLowerCase().endsWith('.glb')) {
    throw createHttpError(400, 'Only .glb uploads are supported.');
  }

  if (!data?.length) {
    throw createHttpError(400, 'Uploaded file is empty.');
  }

  if (data.length > maxUploadBytes) {
    throw createHttpError(413, 'Model exceeds the 40MB limit.');
  }

  if (!isValidGlbBuffer(data)) {
    throw createHttpError(400, 'Uploaded file is not a valid GLB binary.');
  }

  const fileSlug = toFileSlug(originalFileName);
  const uniqueFileName = `${Date.now()}-${fileSlug}-${crypto.randomBytes(4).toString('hex')}.glb`;
  const destination = path.join(uploadDir, uniqueFileName);

  const modelRecord = {
    id,
    name: deriveModelName(originalFileName, name),
    path: `/uploads/${uniqueFileName}`,
    source,
    format: 'glb',
    uploadedBy,
    originalFileName,
    createdAt: new Date().toISOString()
  };

  return withDatabaseLock(async (database) => {
    const existing = database.uploads.find((model) => model.id === id);
    if (existing) return existing;
    await fs.writeFile(destination, data);
    try {
      database.uploads.push(modelRecord);
      await writeDatabase(database);
      return modelRecord;
    } catch (error) {
      await fs.rm(destination, { force: true });
      throw error;
    }
  });
}

async function handleGetModels(res) {
  const models = await withDatabaseLock(pruneBrokenUploadRecords);
  sendJson(res, 200, { models });
}

async function handleUploadModel(req, res) {
  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw createHttpError(415, 'Use application/json for uploads.');
  }

  const payload = await readJsonBody(req, maxUploadBytes * 1.4);
  const originalFileName = typeof payload.fileName === 'string' ? payload.fileName.trim() : '';
  const dataBase64 = typeof payload.dataBase64 === 'string' ? payload.dataBase64.trim() : '';
  const uploadedBy = typeof payload.uploadedBy === 'string' ? payload.uploadedBy.trim().toLowerCase() : '';

  if (!originalFileName || !dataBase64) {
    throw createHttpError(400, 'fileName and dataBase64 are required.');
  }

  const binary = Buffer.from(dataBase64, 'base64');
  const modelRecord = await storeModelBuffer({
    fileName: originalFileName,
    data: binary,
    name: payload.name,
    uploadedBy,
    source: 'upload'
  });

  sendJson(res, 201, { model: modelRecord });
}

function validatePhotogrammetryPayload(payload) {
  const frames = Array.isArray(payload.frames) ? payload.frames : [];
  if (frames.length < minPhotogrammetryFrames) {
    throw createHttpError(400, `At least ${minPhotogrammetryFrames} frames are required.`);
  }

  if (frames.length > maxPhotogrammetryFrames) {
    throw createHttpError(400, `At most ${maxPhotogrammetryFrames} frames are supported.`);
  }

  const missingDataFrameIndexes = [];
  for (const [index, frame] of frames.entries()) {
    if (!frame || typeof frame.dataBase64 !== 'string' || !frame.dataBase64.trim()) {
      missingDataFrameIndexes.push(index + 1);
      continue;
    }

    const mimeType = String(frame.mimeType || '').toLowerCase();
    if (mimeType && !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      throw createHttpError(400, 'Frames must be JPEG, PNG, or WebP images.');
    }
  }

  if (missingDataFrameIndexes.length) {
    const previewIndexes = missingDataFrameIndexes.slice(0, 8).join(', ');
    const suffix = missingDataFrameIndexes.length > 8 ? ', ...' : '';
    throw createHttpError(
      400,
      `Invalid scan frames: ${missingDataFrameIndexes.length} frame(s) missing image data (${previewIndexes}${suffix}). Record again with the page visible and keep the phone awake.`
    );
  }
}

function getPayloadObject(payload) {
  if (payload?.result && typeof payload.result === 'object') {
    return payload.result;
  }

  return payload && typeof payload === 'object' ? payload : {};
}

function getModelPayload(payload) {
  const root = getPayloadObject(payload);
  if (root.model && typeof root.model === 'object') {
    return root.model;
  }

  return root;
}

function getFirstString(...values) {
  return values.find((value) => typeof value === 'string' && value.trim())?.trim() || '';
}

function stripDataUriPrefix(value) {
  const data = String(value || '').trim();
  const commaIndex = data.indexOf(',');
  return commaIndex >= 0 ? data.slice(commaIndex + 1) : data;
}

function ensureGlbFileName(fileName, fallbackName) {
  const safeFileName = String(fileName || '').trim() || `${toFileSlug(fallbackName)}.glb`;
  return safeFileName.toLowerCase().endsWith('.glb') ? safeFileName : `${safeFileName}.glb`;
}

function resolveServiceUrl(value, baseUrl = photogrammetryApiUrl) {
  if (!value) {
    return '';
  }

  return new URL(value, baseUrl).toString();
}

function getPhotogrammetryHeaders() {
  const headers = {
    Accept: 'application/json'
  };

  if (photogrammetryApiKey) {
    headers.Authorization = `Bearer ${photogrammetryApiKey}`;
  }

  return headers;
}

function shouldSendPhotogrammetryAuth(url) {
  if (!photogrammetryApiKey) {
    return false;
  }

  try {
    return new URL(url).origin === new URL(photogrammetryApiUrl).origin;
  } catch {
    return false;
  }
}

async function fetchPhotogrammetryJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || photogrammetryRequestTimeoutMs;
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw createHttpError(502, payload.error || payload.message || `Photogrammetry service responded with ${response.status}.`);
    }

    return { statusCode: response.status, payload };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw createHttpError(504, 'Photogrammetry service timed out.');
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function pollPhotogrammetryService(statusUrl) {
  const startedAt = Date.now();
  const pollDelayMs = 5000;

  while (Date.now() - startedAt < photogrammetryRequestTimeoutMs) {
    await sleep(pollDelayMs);

    const { payload } = await fetchPhotogrammetryJson(statusUrl, {
      method: 'GET',
      headers: getPhotogrammetryHeaders(),
      timeoutMs: Math.min(60_000, photogrammetryRequestTimeoutMs)
    });

    const state = String(payload.status || payload.state || '').toLowerCase();
    if (state === 'failed' || state === 'error' || state === 'cancelled') {
      throw createHttpError(502, payload.error || payload.message || 'Photogrammetry failed.');
    }

    if (
      state === 'succeeded' ||
      state === 'complete' ||
      state === 'completed' ||
      state === 'done' ||
      payload.model ||
      payload.dataBase64 ||
      payload.glbBase64 ||
      payload.modelUrl ||
      payload.glbUrl
    ) {
      return payload.result || payload;
    }
  }

  throw createHttpError(504, 'Photogrammetry service timed out.');
}

async function callPhotogrammetryService(payload) {
  const headers = {
    ...getPhotogrammetryHeaders(),
    'Content-Type': 'application/json'
  };
  const { statusCode, payload: servicePayload } = await fetchPhotogrammetryJson(photogrammetryApiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const root = getPayloadObject(servicePayload);
  const state = String(root.status || root.state || '').toLowerCase();
  const statusUrl = resolveServiceUrl(root.statusUrl || root.pollUrl || '');

  if (statusUrl && (statusCode === 202 || state === 'queued' || state === 'processing')) {
    return pollPhotogrammetryService(statusUrl);
  }

  return servicePayload;
}

async function fetchRemoteGlb(modelUrl) {
  const response = await fetch(modelUrl, {
    headers: shouldSendPhotogrammetryAuth(modelUrl)
      ? { Authorization: `Bearer ${photogrammetryApiKey}` }
      : undefined
  });

  if (!response.ok) {
    throw createHttpError(502, `Generated model download failed with ${response.status}.`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

async function readGlbFromPhotogrammetryPayload(payload, fallbackName) {
  const root = getPayloadObject(payload);
  const modelPayload = getModelPayload(payload);
  const dataBase64 = getFirstString(
    modelPayload.dataBase64,
    modelPayload.modelDataBase64,
    modelPayload.glbBase64,
    root.dataBase64,
    root.glbBase64
  );
  const modelUrl = resolveServiceUrl(
    getFirstString(modelPayload.modelUrl, modelPayload.url, modelPayload.glbUrl, root.modelUrl, root.glbUrl)
  );
  const fileName = ensureGlbFileName(getFirstString(modelPayload.fileName, root.fileName), fallbackName);

  if (dataBase64) {
    return {
      fileName,
      buffer: Buffer.from(stripDataUriPrefix(dataBase64), 'base64')
    };
  }

  if (modelUrl) {
    return {
      fileName,
      buffer: await fetchRemoteGlb(modelUrl)
    };
  }

  throw createHttpError(502, 'Photogrammetry service did not return a GLB file.');
}

function getFrameFileExtension(mimeType) {
  const normalizedMimeType = String(mimeType || '').toLowerCase();
  if (normalizedMimeType === 'image/png') return 'png';
  if (normalizedMimeType === 'image/webp') return 'webp';
  return 'jpg';
}

function isValidImageBuffer(buffer, mimeType) {
  if (!buffer?.length) {
    return false;
  }

  const normalizedMimeType = String(mimeType || '').toLowerCase();
  if (normalizedMimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (normalizedMimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }

  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

async function writePhotogrammetryFrames(frames, imagesDir) {
  await fs.mkdir(imagesDir, { recursive: true });

  for (const [index, frame] of frames.entries()) {
    const mimeType = String(frame.mimeType || 'image/jpeg').toLowerCase();
    const data = Buffer.from(stripDataUriPrefix(frame.dataBase64), 'base64');

    if (!isValidImageBuffer(data, mimeType)) {
      throw createHttpError(400, `Frame ${index + 1} is not a valid image.`);
    }

    const fileName = `${String(index + 1).padStart(3, '0')}.${getFrameFileExtension(mimeType)}`;
    await fs.writeFile(path.join(imagesDir, fileName), data);
  }
}

function runCommand(command, args, { cwd, timeoutMs, label }) {
  return new Promise((resolve, reject) => {
    let output = '';
    let settled = false;
    let timedOut = false;
    const maxOutputLength = 16_000;
    const useShell = process.platform === 'win32' && /\.(bat|cmd)$/i.test(command);
    const child = spawn(command, args, {
      cwd,
      env: {
        ...process.env,
        OMP_NUM_THREADS: String(photogrammetryMaxThreads),
        OPENBLAS_NUM_THREADS: String(photogrammetryMaxThreads),
        MKL_NUM_THREADS: String(photogrammetryMaxThreads),
        NUMEXPR_NUM_THREADS: String(photogrammetryMaxThreads)
      },
      windowsHide: true,
      shell: useShell
    });

    function appendOutput(chunk) {
      output += chunk.toString();
      if (output.length > maxOutputLength) {
        output = output.slice(output.length - maxOutputLength);
      }
    }

    const timeoutId = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.on('data', appendOutput);
    child.stderr.on('data', appendOutput);

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      reject(createHttpError(500, `${label} could not start: ${error.message}`));
    });

    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);

      if (timedOut) {
        reject(createHttpError(504, `${label} timed out.`));
        return;
      }

      if (code !== 0) {
        const summary = summarizeCommandFailure(output);
        const detail = summary ? ` ${summary}` : '';
        const status = label === 'Meshroom photogrammetry' ? 422 : 502;
        reject(createHttpError(status, `${label} failed with exit code ${code}.${detail}`));
        return;
      }

      resolve(output);
    });
  });
}

async function findFilesByExtension(startDir, extensions) {
  const matches = [];
  const normalizedExtensions = new Set(extensions.map((extension) => extension.toLowerCase()));

  async function walk(dir) {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const candidate = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(candidate);
        continue;
      }

      if (entry.isFile() && normalizedExtensions.has(path.extname(entry.name).toLowerCase())) {
        matches.push(candidate);
      }
    }
  }

  await walk(startDir);
  return matches;
}

async function findRecentFilesByExtension(startDirs, extensions, minModifiedAtMs) {
  const seen = new Set();
  const matches = [];

  for (const startDir of startDirs) {
    if (!startDir || !existsSync(startDir)) {
      continue;
    }

    const files = await findFilesByExtension(startDir, extensions);
    for (const filePath of files) {
      const normalizedPath = path.resolve(filePath);
      if (seen.has(normalizedPath)) {
        continue;
      }

      seen.add(normalizedPath);

      try {
        const stats = await fs.stat(normalizedPath);
        if (stats.mtimeMs >= minModifiedAtMs) {
          matches.push(normalizedPath);
        }
      } catch {
        // Ignore files that disappear while Meshroom is still cleaning up.
      }
    }
  }

  return matches;
}

function choosePhotogrammetryMeshFile(files) {
  const scoredFiles = files.map((filePath) => {
    const lowerPath = filePath.toLowerCase().replace(/\\/g, '/');
    let score = 0;

    if (lowerPath.endsWith('.glb')) score += 80;
    if (lowerPath.endsWith('.obj')) score += 60;
    if (lowerPath.includes('texturedmesh')) score += 30;
    if (lowerPath.includes('texturing')) score += 10;

    return { filePath, score };
  });

  scoredFiles.sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath));
  return scoredFiles[0]?.filePath || '';
}

function selectEvenlySpacedFiles(files, maxCount) {
  if (files.length <= maxCount) {
    return files;
  }

  const selected = [];
  const selectedIndexes = new Set();
  const lastIndex = files.length - 1;

  for (let index = 0; index < maxCount; index += 1) {
    const sourceIndex = Math.round((index * lastIndex) / (maxCount - 1));
    if (!selectedIndexes.has(sourceIndex)) {
      selectedIndexes.add(sourceIndex);
      selected.push(files[sourceIndex]);
    }
  }

  return selected;
}

function pathIsInside(parentDir, childPath) {
  const relation = path.relative(parentDir, childPath);
  return relation && !relation.startsWith('..') && !path.isAbsolute(relation);
}

function toWebUploadPath(...parts) {
  return `/uploads/${parts.join('/')}`.replace(/\\/g, '/').replace(/\/+/g, '/');
}

async function storeModelAssetFolder({ sourceDir, modelFile, name, uploadedBy = '', source = 'photogrammetry' }) {
  const sourceRoot = path.resolve(sourceDir);
  const sourceModelFile = path.resolve(modelFile);

  if (!pathIsInside(sourceRoot, sourceModelFile)) {
    throw createHttpError(500, 'Photogrammetry output path is invalid.');
  }

  const extension = path.extname(sourceModelFile).toLowerCase().replace('.', '');
  if (!['obj', 'glb', 'gltf'].includes(extension)) {
    throw createHttpError(502, 'Photogrammetry output format is not supported.');
  }

  const folderSlug = `${Date.now()}-${toFileSlug(name)}-${crypto.randomBytes(4).toString('hex')}`;
  const destinationDir = path.join(uploadDir, folderSlug);
  await fs.cp(sourceRoot, destinationDir, { recursive: true });

  const relativeModelPath = path.relative(sourceRoot, sourceModelFile).replace(/\\/g, '/');
  const modelRecord = {
    id: crypto.randomUUID(),
    name: deriveModelName(`${name}.${extension}`, name),
    path: toWebUploadPath(folderSlug, relativeModelPath),
    assetRoot: toWebUploadPath(folderSlug),
    source,
    format: extension,
    uploadedBy,
    originalFileName: path.basename(sourceModelFile),
    createdAt: new Date().toISOString()
  };

  await withDatabaseLock(async (database) => {
    database.uploads.push(modelRecord);
    await writeDatabase(database);
  });

  return modelRecord;
}

async function convertObjToGlb(objFile, outputFile) {
  await runCommand(
    blenderPath,
    [
      '--background',
      '--python',
      blenderObjToGlbScript,
      '--',
      objFile,
      outputFile,
      String(photogrammetryDecimateRatio)
    ],
    {
      cwd: path.dirname(objFile),
      timeoutMs: Math.min(15 * 60 * 1000, photogrammetryRequestTimeoutMs),
      label: 'Blender OBJ to GLB conversion'
    }
  );
}

async function convertFramesToPreviewGlb(imageFiles, outputFile) {
  await runCommand(
    blenderPath,
    [
      '--background',
      '--python',
      blenderFramesToPreviewScript,
      '--',
      outputFile,
      ...imageFiles
    ],
    {
      cwd: path.dirname(outputFile),
      timeoutMs: Math.min(10 * 60 * 1000, photogrammetryRequestTimeoutMs),
      label: 'Blender scan preview generation'
    }
  );
}

async function convertFramesToReliefGlb(imageFiles, outputFile) {
  await runCommand(
    blenderPath,
    [
      '--background',
      '--python',
      blenderFramesToReliefScript,
      '--',
      outputFile,
      String(photogrammetryReliefGrid),
      String(photogrammetryReliefDepth),
      ...imageFiles
    ],
    {
      cwd: path.dirname(outputFile),
      timeoutMs: Math.min(10 * 60 * 1000, photogrammetryRequestTimeoutMs),
      label: 'Blender photo relief generation'
    }
  );
}

async function createPhotogrammetryPhotoRelief({ imagesDir, jobDir, proposedName, uploadedBy, originalError }) {
  if (!blenderPath) {
    if (originalError) {
      throw originalError;
    }

    throw createHttpError(
      422,
      'Blender is not configured for photo relief generation.'
    );
  }

  const capturedImageFiles = (await findFilesByExtension(imagesDir, ['.jpg', '.jpeg', '.png', '.webp'])).sort();
  const reliefImageFiles = selectEvenlySpacedFiles(capturedImageFiles, photogrammetryPreviewFrameCount);
  if (!reliefImageFiles.length) {
    if (originalError) {
      throw originalError;
    }

    throw createHttpError(422, 'No captured frames were available for photo relief generation.');
  }

  const reliefName = `${deriveModelName('photo-relief.glb', proposedName)} Relief`;
  const reliefFile = path.join(jobDir, 'photo-relief.glb');

  console.warn(
    `[model-server] Creating photo relief GLB from ${reliefImageFiles.length} captured frame candidates.`
  );

  try {
    await convertFramesToReliefGlb(reliefImageFiles, reliefFile);
    const generatedBuffer = await fs.readFile(reliefFile);
    return storeModelBuffer({
      fileName: `${toFileSlug(reliefName)}.glb`,
      data: generatedBuffer,
      name: reliefName,
      uploadedBy,
      source: 'photogrammetry'
    });
  } catch (fallbackError) {
    if (originalError) {
      const error = createHttpError(
        originalError.status || 422,
        `${originalError.message} Photo relief generation also failed: ${fallbackError.message}`
      );
      throw error;
    }

    throw fallbackError;
  }
}

async function createPhotogrammetryPreviewFallback({ imagesDir, jobDir, proposedName, uploadedBy, originalError }) {
  if (!blenderPath) {
    if (originalError) {
      throw originalError;
    }

    throw createHttpError(
      422,
      'Meshroom did not produce a mesh and Blender is not configured for scan preview fallback.'
    );
  }

  const capturedImageFiles = (await findFilesByExtension(imagesDir, ['.jpg', '.jpeg', '.png', '.webp'])).sort();
  const previewImageFiles = selectEvenlySpacedFiles(capturedImageFiles, photogrammetryPreviewFrameCount);
  if (previewImageFiles.length < 3) {
    if (originalError) {
      throw originalError;
    }

    throw createHttpError(422, 'Not enough captured frames were available for a scan preview fallback.');
  }

  const previewName = `${deriveModelName('scan-preview.glb', proposedName)} Preview`;
  const previewFile = path.join(jobDir, 'scan-preview.glb');

  console.warn(
    `[model-server] Meshroom did not produce a mesh for this scan; creating a ${previewImageFiles.length}-frame preview GLB instead.`
  );

  try {
    await convertFramesToPreviewGlb(previewImageFiles, previewFile);
    const generatedBuffer = await fs.readFile(previewFile);
    return storeModelBuffer({
      fileName: `${toFileSlug(previewName)}.glb`,
      data: generatedBuffer,
      name: previewName,
      uploadedBy,
      source: 'photogrammetry'
    });
  } catch (fallbackError) {
    if (originalError) {
      const error = createHttpError(
        originalError.status || 422,
        `${originalError.message} Scan preview fallback also failed: ${fallbackError.message}`
      );
      throw error;
    }

    throw fallbackError;
  }
}

async function createPhotogrammetryPhotoFallback({ imagesDir, jobDir, proposedName, uploadedBy, originalError }) {
  if (photogrammetryFallbackMode === 'preview' || photogrammetryFallbackMode === 'photostack') {
    return createPhotogrammetryPreviewFallback({
      imagesDir,
      jobDir,
      proposedName,
      uploadedBy,
      originalError
    });
  }

  try {
    return await createPhotogrammetryPhotoRelief({
      imagesDir,
      jobDir,
      proposedName,
      uploadedBy,
      originalError
    });
  } catch (error) {
    if (photogrammetryFallbackMode === 'reliefonly' || photogrammetryFallbackMode === 'photoreliefonly') {
      throw error;
    }

    console.warn(`[model-server] Photo relief fallback failed; trying photo-stack preview. ${error.message}`);
    return createPhotogrammetryPreviewFallback({
      imagesDir,
      jobDir,
      proposedName,
      uploadedBy,
      originalError: error
    });
  }
}

async function createModelFromExternalPhotogrammetry(payload, proposedName, uploadedBy) {
  const servicePayload = await callPhotogrammetryService({
    ...payload,
    name: proposedName
  });
  const generatedModel = await readGlbFromPhotogrammetryPayload(servicePayload, proposedName);
  return storeModelBuffer({
    fileName: generatedModel.fileName,
    data: generatedModel.buffer,
    name: proposedName,
    uploadedBy,
    source: 'photogrammetry'
  });
}

async function createModelFromLocalPhotogrammetry(payload, proposedName, uploadedBy) {
  const jobName = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;
  const jobDir = path.join(photogrammetryWorkDir, jobName);
  const imagesDir = path.join(jobDir, 'images');
  const outputDir = path.join(jobDir, 'output');
  const cacheDir = path.join(jobDir, 'cache');
  const jobStartedAtMs = Date.now() - 5000;

  try {
    await fs.mkdir(outputDir, { recursive: true });
    await fs.mkdir(cacheDir, { recursive: true });
    await writePhotogrammetryFrames(payload.frames, imagesDir);
    console.log(
      `[model-server] Photogrammetry job ${jobName}: saved ${payload.frames.length} frames; local mode ${photogrammetryLocalMode}.`
    );

    if (photogrammetryLocalMode === 'photorelief' || photogrammetryLocalMode === 'relief') {
      return createPhotogrammetryPhotoRelief({
        imagesDir,
        jobDir,
        proposedName,
        uploadedBy
      });
    }

    if (photogrammetryLocalMode === 'preview' || photogrammetryLocalMode === 'photostack') {
      return createPhotogrammetryPreviewFallback({
        imagesDir,
        jobDir,
        proposedName,
        uploadedBy
      });
    }

    const meshroomArgs = [
      '--input',
      imagesDir,
      '--pipeline',
      photogrammetryPipeline,
      '--output',
      outputDir,
      '--cache',
      cacheDir,
      '--save',
      path.join(jobDir, 'meshroom-project.mg'),
      '--compute',
      'yes',
      '--forceCompute',
      '--verbose',
      'info'
    ];

    const meshroomParamOverrides = [`FeatureExtraction:maxThreads=${photogrammetryMaxThreads}`];
    if (photogrammetryDescriberTypes) {
      meshroomParamOverrides.push(`FeatureExtraction:describerTypes=${photogrammetryDescriberTypes}`);
    }

    if (photogrammetryDescriberPreset) {
      meshroomParamOverrides.push(`FeatureExtraction:describerPreset=${photogrammetryDescriberPreset}`);
    }

    if (photogrammetryDescriberQuality) {
      meshroomParamOverrides.push(`FeatureExtraction:describerQuality=${photogrammetryDescriberQuality}`);
    }

    if (photogrammetryMaxFeatures > 0) {
      meshroomParamOverrides.push(`FeatureExtraction:maxNbFeatures=${photogrammetryMaxFeatures}`);
    }

    if (photogrammetryDownscale) {
      meshroomParamOverrides.push(`Texturing:downscale=${photogrammetryDownscale}`);
    }

    if (meshroomParamOverrides.length) {
      meshroomArgs.push('--paramOverrides', ...meshroomParamOverrides);
    }

    let meshroomError = null;
    try {
      await runCommand(meshroomBatchPath, meshroomArgs, {
        cwd: jobDir,
        timeoutMs: photogrammetryRequestTimeoutMs,
        label: 'Meshroom photogrammetry'
      });
    } catch (error) {
      meshroomError = error;
      console.warn(`[model-server] Photogrammetry job ${jobName}: ${error.message}`);
    }

    if (meshroomError) {
      return createPhotogrammetryPhotoFallback({
        imagesDir,
        jobDir,
        proposedName,
        uploadedBy,
        originalError: meshroomError
      });
    }

    const meshFiles = await findRecentFilesByExtension(
      [outputDir, cacheDir, path.join(os.tmpdir(), 'MeshroomCache')],
      ['.glb', '.obj'],
      jobStartedAtMs
    );
    const meshFile = choosePhotogrammetryMeshFile(meshFiles);
    if (!meshFile) {
      return createPhotogrammetryPhotoFallback({
        imagesDir,
        jobDir,
        proposedName,
        uploadedBy,
        originalError: createHttpError(
          422,
          'Meshroom finished, but no supported mesh output was found. Try a slower scan with more texture and overlap.'
        )
      });
    }

    console.log(`[model-server] Photogrammetry job ${jobName}: found mesh ${meshFile}.`);

    if (path.extname(meshFile).toLowerCase() === '.glb') {
      const generatedBuffer = await fs.readFile(meshFile);
      return storeModelBuffer({
        fileName: path.basename(meshFile),
        data: generatedBuffer,
        name: proposedName,
        uploadedBy,
        source: 'photogrammetry'
      });
    }

    if (blenderPath) {
      const glbFile = path.join(jobDir, 'model.glb');
      await convertObjToGlb(meshFile, glbFile);
      const generatedBuffer = await fs.readFile(glbFile);
      return storeModelBuffer({
        fileName: `${toFileSlug(proposedName)}.glb`,
        data: generatedBuffer,
        name: proposedName,
        uploadedBy,
        source: 'photogrammetry'
      });
    }

    return storeModelAssetFolder({
      sourceDir: pathIsInside(outputDir, meshFile) ? outputDir : path.dirname(meshFile),
      modelFile: meshFile,
      name: proposedName,
      uploadedBy,
      source: 'photogrammetry'
    });
  } finally {
    if (!keepPhotogrammetryJobs) {
      await fs.rm(jobDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function handleCreatePhotogrammetry(req, res) {
  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw createHttpError(415, 'Use application/json for photogrammetry requests.');
  }

  const usesBlenderOnlyLocalMode =
    photogrammetryLocalMode === 'photorelief' ||
    photogrammetryLocalMode === 'relief' ||
    photogrammetryLocalMode === 'preview' ||
    photogrammetryLocalMode === 'photostack';

  if (!photogrammetryApiUrl && !meshroomBatchPath && !(usesBlenderOnlyLocalMode && blenderPath)) {
    throw createHttpError(
      503,
      'Photogrammetry is not configured. Set MESHROOM_BATCH_PATH, BLENDER_PATH with PHOTOGRAMMETRY_LOCAL_MODE=photoRelief, or PHOTOGRAMMETRY_API_URL for a worker.'
    );
  }

  const payload = await readJsonBody(req, maxPhotogrammetryPayloadBytes);
  validatePhotogrammetryPayload(payload);

  const proposedName = deriveModelName('photogrammetry-scan.glb', payload.name || 'Photogrammetry Scan');
  const uploadedBy = typeof payload.uploadedBy === 'string' ? payload.uploadedBy.trim().toLowerCase() : '';
  const modelRecord = photogrammetryApiUrl
    ? await createModelFromExternalPhotogrammetry(payload, proposedName, uploadedBy)
    : await createModelFromLocalPhotogrammetry(payload, proposedName, uploadedBy);

  sendJson(res, 201, { model: modelRecord });
}

async function handleRenameModel(req, res, modelId) {
  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw createHttpError(415, 'Use application/json for rename.');
  }

  const payload = await readJsonBody(req, 16 * 1024);
  const nextNameRaw = typeof payload.name === 'string' ? payload.name.trim() : '';
  const nextName = nextNameRaw.replace(/\s+/g, ' ').slice(0, 80);

  if (!nextName) {
    throw createHttpError(400, 'Model name is required.');
  }

  const updatedModel = await withDatabaseLock(async (database) => {
    const modelIndex = database.uploads.findIndex((model) => model.id === modelId);
    if (modelIndex < 0) throw createHttpError(404, 'Model not found.');
    const model = { ...database.uploads[modelIndex], name: nextName, updatedAt: new Date().toISOString() };
    database.uploads[modelIndex] = model;
    await writeDatabase(database);
    return model;
  });

  sendJson(res, 200, { model: updatedModel });
}

async function handleDeleteModel(res, modelId) {
  const removedModel = await withDatabaseLock(async (database) => {
    const modelIndex = database.uploads.findIndex((model) => model.id === modelId);
    if (modelIndex < 0) throw createHttpError(404, 'Model not found.');
    const [model] = database.uploads.splice(modelIndex, 1);
    await writeDatabase(database);
    return model;
  });

  const assetRootPath = removedModel.assetRoot ? toUploadFilePath(removedModel.assetRoot) : null;
  const filePath = toUploadFilePath(removedModel.path);
  const cleanup = assetRootPath
    ? await removeUploadDirectoryWithRetry(assetRootPath)
    : await removeUploadFileWithRetry(filePath);

  if (cleanup.error) {
    console.warn(`[model-server] File cleanup warning for model ${modelId}:`, cleanup.error.message);
  }
  await modelPipelines.removeWheelFiles(modelId).catch((error) => {
    console.warn(`[model-server] Wheel artifact cleanup for ${modelId}:`, error.message);
  });

  sendJson(res, 200, {
    deleted: true,
    model: removedModel,
    cleanup: {
      removedAsset: cleanup.removed === true,
      warning: cleanup.error ? cleanup.error.message : null
    }
  });
}

async function handleUploads(res, pathname) {
  const uploadSubpath = pathname.slice('/uploads/'.length);
  const candidate = normalizePathInside(uploadDir, uploadSubpath);
  if (!candidate) {
    sendNotFound(res);
    return;
  }

  const served = await sendStaticFile(res, candidate);
  if (!served) {
    sendNotFound(res);
  }
}

async function handleBuiltApp(res, pathname) {
  if (pathname === '/') {
    res.writeHead(302, { Location: `${appBasePath}/` });
    res.end();
    return;
  }

  const baseWithSlash = `${appBasePath}/`;
  if (pathname === appBasePath) {
    res.writeHead(302, { Location: baseWithSlash });
    res.end();
    return;
  }

  if (!pathname.startsWith(baseWithSlash)) {
    sendNotFound(res);
    return;
  }

  const appRelativePath = pathname.slice(baseWithSlash.length) || 'index.html';
  const targetAsset = normalizePathInside(distDir, appRelativePath);

  if (targetAsset) {
    const served = await sendStaticFile(res, targetAsset);
    if (served) {
      return;
    }
  }

  const indexFile = path.join(distDir, 'index.html');
  const servedIndex = await sendStaticFile(res, indexFile);
  if (!servedIndex) {
    sendJson(res, 500, {
      error: 'Production build not found. Run "npm run build" before starting the server.'
    });
  }
}

async function getLocalModel(id) {
  return (await readDatabase()).uploads.find((model) => model.id === id);
}

async function getLocalModelHash(id) {
  const model = await getLocalModel(id);
  const file = model && toUploadFilePath(model.path);
  if (!file || !await pathIsFile(file)) return null;
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const modelPipelines = createModelPipelines({
  projectRoot, dataDir, sendJson, storeModel: storeModelBuffer,
  cameraAvailable: process.env.MODEL_PIPELINE_LOCAL === 'true' && Boolean(photogrammetryApiUrl || meshroomBatchPath ||
    (blenderPath && ['photorelief', 'relief', 'preview', 'photostack'].includes(photogrammetryLocalMode))),
  hasModel: getLocalModel,
  getModelHash: getLocalModelHash
});

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const modelId = extractModelIdFromPath(pathname);
    const isCorsRequest = applyCors(req, res, pathname);

    if (isCorsRequest && req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (await modelPipelines.handle(req, res, url)) return;

    if (req.method === 'GET' && pathname.startsWith('/wheel-studio/')) {
      const candidate = modelPipelines.studioReady() && normalizePathInside(modelPipelines.wheelDist,
        pathname.slice('/wheel-studio/'.length) || 'index.html');
      if (!candidate || !await sendStaticFile(res, candidate)) sendNotFound(res);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/models') {
      await handleGetModels(res);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/models') {
      await handleUploadModel(req, res);
      return;
    }

    if (
      req.method === 'POST' &&
      (pathname === '/api/photogrammetry' || pathname === '/api/reconstructions')
    ) {
      await handleCreatePhotogrammetry(req, res);
      return;
    }

    if (req.method === 'PATCH' && modelId) {
      await handleRenameModel(req, res, modelId);
      return;
    }

    if (req.method === 'DELETE' && modelId) {
      await handleDeleteModel(res, modelId);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      await handleUploads(res, pathname);
      return;
    }

    if (!devMode && req.method === 'GET') {
      await handleBuiltApp(res, pathname);
      return;
    }

    sendNotFound(res);
  } catch (error) {
    const status = error.status || 500;
    const message = status >= 500 ? 'Internal server error.' : error.message;

    if (status >= 500) {
      console.error(error);
    }

    sendJson(res, status, { error: message });
  }
});

await ensureStorage();

server.listen(port, host, () => {
  const mode = devMode ? 'development API mode' : 'production web mode';
  console.log(`[model-server] Running in ${mode} at http://localhost:${port}`);
});
