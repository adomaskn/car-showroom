const filesId = 'pipeline-files';
const kinds = {
  video: '.mp4,.mov,.m4v',
  photos: '.jpg,.jpeg,.png,.webp',
  blueprint: '.zip',
  texture: '.glb'
};
const messages = {
  en: {
    generate: 'Generate 3D model', wheels: 'Design wheels', showFitted: 'Show fitted wheels', close: 'Close', input: 'Input', files: 'Files',
    video: 'Video scan', photos: 'Photo scan', blueprint: 'Blueprint ZIP', texture: 'Apply a texture',
    capture: 'Capture', orbit: 'Camera moves around the subject', turntable: 'Subject rotates on a turntable',
    pattern: 'Pattern', name: 'Model name', submit: 'Start generation', resume: 'Resume job',
    checkerboard: 'Checkerboard', stripes: 'Stripes', grid: 'Grid', dots: 'Dots',
    hexagons: 'Hexagons', waves: 'Waves', noise: 'Noise', download: 'Download saved design',
    videoHelp: 'Use one MP4, MOV or M4V up to 250 MB.',
    photosHelp: 'Choose 20–32 overlapping JPEG, PNG or WebP photos, up to 50 MB total.',
    blueprintHelp: 'Use a ZIP up to 50 MB with manifest.json and its referenced blueprint images.',
    textureHelp: 'Choose a GLB up to 40 MB or leave the field empty to use the active model.',
    offline: 'Generation server offline.', unavailable: 'Generation workers unavailable.',
    signedOut: 'Sign in to generate models.', available: 'Generation server online.',
    selectedRequired: 'Select a saved blueprint model to open Wheel Studio.',
    sending: 'Uploading input…', queued: 'Queued', running: 'Generating',
    saving: 'Saving model to library…', saved: 'Model saved', failed: 'Generation failed',
    cancelled: 'Generation cancelled.', photoCount: 'Choose 20–32 photos.', fileRequired: 'Choose a file.',
    pendingJob: 'Resume the current job before starting another.',
    wheelLoading: 'Loading wheel handoff…', wheelMissing: 'This model needs a vehicle handoff from a blueprint job.',
    projectSaved: 'Wheel project saved.', designSaved: 'Wheel design saved.', noDesign: 'No saved design yet.',
    fitSaving: 'Saving fitted wheels…', fitApplied: 'Fitted wheels applied. Close Wheel Studio to see them in the showroom.',
    fitMismatch: 'This wheel design belongs to a different vehicle.'
  },
  lt: {
    generate: 'Generuoti 3D modelį', wheels: 'Kurti ratus', showFitted: 'Rodyti pritaikytus ratus', close: 'Uždaryti', input: 'Įvestis', files: 'Failai',
    video: 'Vaizdo įrašo skenavimas', photos: 'Skenavimas iš nuotraukų', blueprint: 'Brėžinių ZIP',
    texture: 'Taikyti tekstūrą', capture: 'Filmavimas', orbit: 'Kamera juda aplink objektą',
    turntable: 'Objektas sukasi ant platformos', pattern: 'Raštas', name: 'Modelio pavadinimas',
    submit: 'Pradėti generavimą', resume: 'Tęsti užduotį', download: 'Atsisiųsti išsaugotą dizainą',
    checkerboard: 'Šachmatų lenta', stripes: 'Juostos', grid: 'Tinklelis', dots: 'Taškai',
    hexagons: 'Šešiakampiai', waves: 'Bangos', noise: 'Triukšmas',
    videoHelp: 'Pasirinkite vieną MP4, MOV arba M4V failą iki 250 MB.',
    photosHelp: 'Pasirinkite 20–32 persidengiančias JPEG, PNG arba WebP nuotraukas, iš viso iki 50 MB.',
    blueprintHelp: 'Pasirinkite ZIP iki 50 MB su manifest.json ir jame nurodytais brėžiniais.',
    textureHelp: 'Pasirinkite GLB iki 40 MB arba palikite lauką tuščią, kad naudotumėte aktyvų modelį.',
    offline: 'Generavimo serveris neprisijungęs.', unavailable: 'Generavimo paslaugos nepasiekiamos.',
    signedOut: 'Prisijunkite, kad galėtumėte generuoti modelius.', available: 'Generavimo serveris prisijungęs.',
    selectedRequired: 'Pasirinkite išsaugotą brėžinių modelį, kad atidarytumėte ratų studiją.',
    sending: 'Įkeliami failai…', queued: 'Laukiama eilėje', running: 'Generuojama',
    saving: 'Modelis saugomas bibliotekoje…', saved: 'Modelis išsaugotas', failed: 'Generuoti nepavyko',
    cancelled: 'Generavimas atšauktas.', photoCount: 'Pasirinkite 20–32 nuotraukas.', fileRequired: 'Pasirinkite failą.',
    pendingJob: 'Prieš pradėdami kitą užduotį, tęskite esamą.',
    wheelLoading: 'Įkeliamas ratų paketas…', wheelMissing: 'Šiam modeliui reikia transporto priemonės paketo iš brėžinių užduoties.',
    projectSaved: 'Ratų projektas išsaugotas.', designSaved: 'Ratų dizainas išsaugotas.', noDesign: 'Išsaugoto dizaino dar nėra.',
    fitSaving: 'Saugomi pritaikyti ratai…', fitApplied: 'Ratai pritaikyti. Uždarykite ratų studiją, kad juos pamatytumėte.',
    fitMismatch: 'Šis ratų dizainas skirtas kitai transporto priemonei.'
  }
};

const byId = (id) => document.getElementById(id);
const wait = () => new Promise((resolve) => setTimeout(resolve, 3000));
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function fittedGlbMatches(bytes, hash) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 20 || bytes.byteLength > 40 * 1024 * 1024) return false;
  try {
    const header = new DataView(bytes);
    const length = header.getUint32(12, true);
    if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
        header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4E4F534A ||
        length > bytes.byteLength - 20) return false;
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)));
    return gltf.nodes?.some(node => node.extras?.wheel_fit_version === 1 && node.extras.source_model_sha256 === hash);
  } catch {
    return false;
  }
}

export function initializeModelPipelines({
  baseUrl, getContext, getLanguage, getModelFile, publish, wheelAsset, onCameraAvailability, onFittedApplied
}) {
  const open = byId('pipeline-open');
  const camera = byId('scan-open-button');
  const wheelOpen = byId('wheel-open');
  const availability = byId('pipeline-availability');
  const dialog = byId('pipeline-dialog');
  const form = byId('pipeline-form');
  const kind = byId('pipeline-kind');
  const files = byId(filesId);
  const resume = byId('pipeline-resume');
  const wheelDialog = byId('wheel-dialog');
  const wheelHost = byId('wheel-frame');
  const wheelStatus = byId('wheel-status');
  const wheelDownload = byId('wheel-download');
  let health = {};
  let activeOwner = null;
  let pending = '';
  let busy = false;
  let feedback = [];
  let studio;
  let wheelModel;
  let wheelSession = 0;
  let checking = false;
  let pendingApply = Promise.resolve();
  const origin = new URL(baseUrl || location.origin, location.href).origin;
  const translate = (key) => messages[getLanguage()]?.[key] ?? messages.en[key];
  const storageKey = (owner) => `showroom-model-job:${origin}:${owner}`;

  function remember(id) {
    pending = id;
    try {
      if (id) localStorage.setItem(storageKey(activeOwner), id);
      else localStorage.removeItem(storageKey(activeOwner));
    } catch {
      // Storage can be disabled. The current tab can still follow the job.
    }
  }

  function restore(owner) {
    try {
      const id = localStorage.getItem(storageKey(owner));
      return idPattern.test(id) ? id : '';
    } catch {
      return '';
    }
  }

  function supportedWheelModel(context, model = context.model) {
    if (!context.owner || !idPattern.test(model?.id)) return false;
    return context.owner === 'local'
      ? model.source === 'blueprint'
      : model.userId === context.owner && model.originalFileName === 'blueprint-model.glb' &&
        model.storagePath?.startsWith(`${context.owner}/generated/`);
  }

  function render() {
    const context = getContext();
    const ownerChanged = activeOwner !== context.owner;
    if (ownerChanged) {
      activeOwner = context.owner;
      pending = activeOwner ? restore(activeOwner) : '';
      feedback = [];
    }
    const online = health.online === true;
    const available = Object.keys(kinds).filter((value) => health[value] === true);
    const canCamera = Boolean(context.owner && (health.photos || health.camera) && !busy && !pending);
    camera.disabled = !canCamera;
    onCameraAvailability?.(canCamera);
    open.disabled = !online || !context.owner || (!available.length && !pending);
    wheelOpen.disabled = !health.wheels || !supportedWheelModel(context);
    wheelOpen.title = wheelOpen.disabled ? translate('selectedRequired') : '';
    if (wheelDialog.open && (!health.wheels || ownerChanged)) wheelDialog.close();
    availability.textContent = translate(!online ? 'offline' : !context.owner ? 'signedOut' :
      available.length || health.camera || health.wheels ? 'available' : 'unavailable');
    for (const element of document.querySelectorAll('[data-pipeline-text]')) {
      const label = translate(element.dataset.pipelineText);
      element.textContent = label;
      if (element.tagName === 'OPTION' && Object.hasOwn(kinds, element.value)) {
        element.disabled = !available.includes(element.value);
      }
    }
    if (available.length && !available.includes(kind.value)) kind.value = available[0];
    byId('pipeline-help').textContent = translate(kind.value + 'Help');
    byId('pipeline-video-options').hidden = kind.value !== 'video';
    byId('pipeline-texture-options').hidden = kind.value !== 'texture';
    files.accept = kinds[kind.value];
    files.multiple = kind.value === 'photos';
    byId('pipeline-submit').disabled = !activeOwner || !health[kind.value] || busy || Boolean(pending);
    for (const input of form.querySelectorAll('input, select')) input.disabled = busy || Boolean(pending);
    resume.hidden = busy || !pending;
    resume.disabled = !online;
    byId('pipeline-status').textContent = feedback.map((piece, index) => index ? piece : translate(piece) ?? piece).join(' ');
    if (ownerChanged && pending && online && !busy) void run();
  }

  function report(key, detail) {
    feedback = [key, detail].filter(Boolean);
    render();
  }

  async function request(route, options = {}, publicRoute = false) {
    const { token } = getContext();
    const headers = new Headers(options.headers);
    if (token && !publicRoute) headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(new URL(`/api/model-pipelines/${route}`, origin), {
      ...options, headers, cache: 'no-store', credentials: 'omit'
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw Object.assign(new Error(problem.error || `Server responded with ${response.status}.`), { status: response.status });
    }
    return response;
  }

  async function check() {
    if (checking) return;
    checking = true;
    const wasOnline = health.online;
    try {
      const response = await request('capabilities', { signal: AbortSignal.timeout(4500) }, true);
      health = await response.json();
    } catch {
      health = {};
    } finally {
      checking = false;
      render();
    }
    if (!wasOnline && health.online && pending && !busy) void run();
  }

  async function run(submission) {
    if (busy || !activeOwner) return;
    const user = activeOwner;
    busy = true;
    render();
    try {
      if (submission) {
        report('sending');
        const job = await submission();
        if (user !== getContext().owner) return;
        remember(job.id);
      }
      const jobId = pending;
      while (user === getContext().owner && jobId === pending && jobId) {
        const job = await request(`jobs/${jobId}`, { signal: AbortSignal.timeout(15000) }).then((response) => response.json());
        if (user !== getContext().owner) return;
        if (job.status === 'completed') {
          report('saving');
          const model = await publish(job, request, user);
          if (user !== getContext().owner) return;
          remember('');
          report('saved', model?.name || job.name);
          return;
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          remember('');
          report(job.status, job.error);
          return;
        }
        report(job.status, job.progress != null ? `${job.progress}%` : job.stage);
        await wait();
      }
    } catch (failure) {
      if (user !== getContext().owner) return;
      if ([404, 413, 422].includes(failure.status)) remember('');
      const detail = translate(failure.message) || failure.message;
      report(detail);
      void check();
    } finally {
      busy = false;
      render();
    }
  }

  async function submit(input, selection, name) {
    const params = new URLSearchParams({ name });
    let body = input[0];
    if (selection === 'photos') {
      if (input.length < 20 || input.length > 32) throw new Error('photoCount');
      body = new FormData();
      for (const file of input) body.append('photos', file);
    } else if (selection === 'texture') {
      if (!body) body = await getModelFile();
      params.set('pattern', byId('pipeline-pattern').value);
    } else if (selection === 'video' && body) {
      params.set('extension', body.name.split('.').pop().toLowerCase());
      params.set('capture', byId('pipeline-capture').value);
    }
    if (!body) throw new Error('fileRequired');
    return request(`jobs/${selection}?${params}`, { method: 'POST', body }).then((response) => response.json());
  }

  function disposeStudio() {
    wheelSession += 1;
    studio?.dispose();
    studio = null;
    wheelModel = null;
    wheelHost.replaceChildren();
    wheelDownload.disabled = true;
  }

  async function openStudio() {
    const context = getContext();
    if (!health.wheels || !supportedWheelModel(context)) return;
    const session = ++wheelSession;
    wheelModel = context.model;
    wheelDialog.showModal();
    wheelStatus.textContent = translate('wheelLoading');
    try {
      const packageFile = await wheelAsset(wheelModel, 'vehicle.zip', request);
      if (!packageFile) throw new Error('wheelMissing');
      const studioUrl = new URL('/wheel-studio/', origin);
      const script = new URL('wheel-studio-client.js', studioUrl).href;
      const { WheelStudioClient } = await import(/* @vite-ignore */ script);
      if (session !== wheelSession) return;
      const iframe = document.createElement('iframe');
      iframe.title = translate('wheels');
      wheelHost.append(iframe);
      const client = new WheelStudioClient({ iframe, url: studioUrl.href });
      studio = client;
      const vehicle = await client.loadVehicle(await packageFile.arrayBuffer(), `${wheelModel.name}.zip`);
      if (session !== wheelSession) return;
      const project = await wheelAsset(wheelModel, 'project.json', request);
      if (project) await client.loadProject(await project.text().then(JSON.parse));
      if (session !== wheelSession) return;
      const model = wheelModel;
      const sourceHash = vehicle.source_model_sha256;
      const save = async (filename, data, key) => {
        try {
          await wheelAsset(model, filename, request, data);
          if (session === wheelSession) wheelStatus.textContent = translate(key);
        } catch (failure) {
          if (session === wheelSession) wheelStatus.textContent = failure.message;
        }
      };
      client.on('project-saved', ({ project: savedProject }) => {
        if (savedProject?.source_model_sha256 !== sourceHash) {
          wheelStatus.textContent = translate('fitMismatch');
          return;
        }
        void save('project.json', new Blob([JSON.stringify(savedProject)], { type: 'application/json' }), 'projectSaved');
      });
      client.on('design-exported', ({ bytes }) =>
        void save('design.zip', new Blob([bytes], { type: 'application/zip' }), 'designSaved'));
      client.on('vehicle-applied', ({ bytes, project: fittedProject, source_model_sha256 }) => {
        if (!sourceHash || source_model_sha256 !== sourceHash || fittedProject?.source_model_sha256 !== sourceHash ||
            !fittedGlbMatches(bytes, sourceHash)) {
          wheelStatus.textContent = translate('fitMismatch');
          return;
        }
        wheelStatus.textContent = translate('fitSaving');
        pendingApply = pendingApply.then(async () => {
          if (getContext().owner !== context.owner) return;
          await wheelAsset(model, 'project.json', request,
            new Blob([JSON.stringify(fittedProject)], { type: 'application/json' }));
          await wheelAsset(model, 'fitted.glb', request, new Blob([bytes], { type: 'model/gltf-binary' }));
          if (session === wheelSession) wheelStatus.textContent = translate('fitApplied');
          if (getContext().owner === context.owner) await onFittedApplied(model);
        }).catch(failure => {
          if (session === wheelSession) wheelStatus.textContent = failure.message;
        });
      });
      wheelDownload.disabled = false;
      wheelStatus.textContent = '';
    } catch (failure) {
      if (session === wheelSession) wheelStatus.textContent = translate(failure.message) || failure.message;
    }
  }

  wheelDownload.addEventListener('click', async () => {
    try {
      const file = await wheelAsset(wheelModel, 'design.zip', request);
      if (!file) throw new Error('noDesign');
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'wheel-design.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      wheelStatus.textContent = translate(failure.message) || failure.message;
    }
  });
  wheelOpen.addEventListener('click', () => void openStudio());
  wheelDialog.addEventListener('close', disposeStudio);
  open.addEventListener('click', () => {
    dialog.showModal();
    render();
  });
  kind.addEventListener('change', () => {
    files.value = '';
    render();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || pending || !health[kind.value]) return;
    const selectedKind = kind.value;
    const sources = Array.from(files.files);
    const name = byId('pipeline-name').value.trim();
    void run(() => submit(sources, selectedKind, name));
  });
  resume.addEventListener('click', () => void run());
  window.addEventListener('online', () => void check());
  window.addEventListener('offline', () => {
    health = {};
    render();
  });
  setInterval(check, 7000);
  render();
  void check();

  return {
    render,
    hasFittedVehicle(model) {
      return supportedWheelModel(getContext(), model)
        ? wheelAsset(model, 'fitted.glb', request, null, true)
        : false;
    },
    getFittedVehicle(model) {
      return supportedWheelModel(getContext(), model) ? wheelAsset(model, 'fitted.glb', request) : null;
    },
    get cameraUsesPhotoWorker() { return health.photos === true; },
    submitCameraFrames(frames, name) {
      if (!health.photos || !activeOwner || busy || pending) throw new Error(translate('pendingJob'));
      if (!dialog.open) dialog.showModal();
      void run(() => submit(frames, 'photos', name));
    }
  };
}
