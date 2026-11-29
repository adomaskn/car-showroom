import './style.css';
import * as THREE from 'three';
import { createClient } from '@supabase/supabase-js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { initializeModelPipelines } from './model-pipelines.js';

const supportedLangs = ['en', 'lt'];
const params = new URLSearchParams(window.location.search);
const requestedLang = (params.get('lang') || 'en').toLowerCase();
let currentLang = supportedLangs.includes(requestedLang) ? requestedLang : 'en';

function normalizeOptionalUrl(value) {
  const trimmed = String(value || '').trim();
  if (/^https?:\/\/your-[^/]+\.example\b/i.test(trimmed)) {
    return '';
  }

  return trimmed;
}

const defaultModelPath = `${import.meta.env.BASE_URL}models/cars/car.glb`;
const defaultModelId = 'default-car';
const maxUploadBytes = 40 * 1024 * 1024;
const maxModelNameLength = 80;
const scanCaptureDurationMs = 32 * 1000;
const scanFrameIntervalMs = 900;
const minScanFrames = 12;
const maxScanFrames = 36;
const scanMaxImageDimension = 1280;
const scanImageQuality = 0.9;
const minPasswordLength = 8;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
const supabaseBucket = (import.meta.env.VITE_SUPABASE_STORAGE_BUCKET || 'car-models').trim();
const supabaseModelsTable = (import.meta.env.VITE_SUPABASE_MODELS_TABLE || 'car_models').trim();
const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
const modelPipelineBaseUrl = normalizeOptionalUrl(import.meta.env.VITE_MODEL_PIPELINE_API_URL);
let modelPipelines;
let pipelineCameraAvailable = false;
const scanMinimum = () => modelPipelines?.cameraUsesPhotoWorker ? 20 : minScanFrames;

const i18n = {
  en: {
    title: 'Car Showroom',
    home: 'Home',
    pauseRotation: 'Pause rotation',
    resumeRotation: 'Resume rotation',
    toggleAriaLabel: 'Switch language',
    loading: 'Loading 3D showroom...',
    checkpoint2: (target) => `Checkpoint 2/4: Scene ready. Loading ${target}...`,
    checkpoint3Success: (name) => `Checkpoint 3/4: Loaded ${name}.`,
    checkpoint3Fail: (name) => `Checkpoint 3/4 failed: could not load ${name}.`,
    checkpoint4: 'Checkpoint 4/4: Renderer running.',
    defaultModelName: 'Default Car',
    modelPanelTitle: 'Model Library',
    modelSelectLabel: 'Active model',
    modelUploadLabel: 'Upload .glb model',
    modelRenameLabel: 'Model name',
    modelOriginLabel: 'Model origin',
    modelOriginDefault: 'Original database model',
    modelOriginLocalUpload: 'Local upload',
    modelOriginPhotogrammetry: 'Photogrammetry scan',
    modelOriginExternalPhotogrammetry: 'External photogrammetry scan',
    modelOriginCloudUploadUnknown: 'Supabase upload',
    modelOriginUploadedByYou: 'Uploaded by you',
    modelOriginUploadedByUser: (user) => `Uploaded by ${user}`,
    modelOriginUnavailable: 'Unknown origin',
    renamePlaceholder: 'Select an uploaded model',
    uploadButton: 'Add model',
    renameButton: 'Rename model',
    deleteButton: 'Delete model',
    scanOpenButton: 'Scan with camera',
    scanPanelTitle: 'Photogrammetry Scan',
    scanStartCameraButton: 'Start camera',
    scanRecordButton: 'Record scan',
    scanStopButton: 'Stop',
    scanSubmitButton: 'Build low-poly model',
    scanCloseButton: 'Close',
    scanProgressLabel: 'Scan progress',
    scanFramesValue: (count) => `${count} frame${count === 1 ? '' : 's'}`,
    scanDurationValue: (seconds) => `${seconds}s`,
    scanInstructionIdle: 'Center the object and start camera.',
    scanInstructionReady: 'Keep the object centered, then record overlapping views.',
    scanInstructionFront: 'Front: keep the full object in frame.',
    scanInstructionRight: 'Move slowly around the right side with steady overlap.',
    scanInstructionBack: 'Back angle: keep steady distance.',
    scanInstructionLeft: 'Move slowly around the left side with steady overlap.',
    scanInstructionFinish: 'Return to the front and stop.',
    scanStatusIdle: 'Ready when you are.',
    scanCameraRequest: 'Requesting camera access...',
    scanCameraReady: 'Camera ready.',
    scanCameraUnavailable: 'Camera is unavailable in this browser.',
    scanCameraFail: (reason) => `Camera failed: ${reason}`,
    scanRecording: 'Recording scan...',
    scanRecordingStopped: (frames) => `Recorded ${frames} frames.`,
    scanTooFewFrames: (min) => `Capture at least ${min} frames before creating a model.`,
    scanPhotogrammetryInProgress: 'Building photogrammetry model...',
    scanPhotogrammetryWaiting: (seconds) => `Still matching photos (${seconds}s)...`,
    scanPhotogrammetrySuccess: (name) => `Created model: ${name}.`,
    scanPhotogrammetryFail: (reason) => `Photogrammetry failed: ${reason}`,
    scanDebugStageIdle: 'Stage: idle',
    scanDebugStageCamera: 'Stage: camera ready',
    scanDebugStageRecording: 'Stage: recording',
    scanDebugStageReady: 'Stage: ready to build',
    scanDebugStageSubmitting: 'Stage: building model',
    scanDebugActionStartCamera: 'Action: start camera',
    scanDebugActionRecord: 'Action: record a slow full circle',
    scanDebugActionStop: 'Action: tap Stop when you have enough overlap',
    scanDebugActionBuild: 'Action: tap Build low-poly model',
    scanDebugActionWait: 'Action: keep this page open',
    scanDebugActionFix: 'Action: fix the message below',
    scanDebugDetail: (frames, min, width, height, dropped) =>
      `Frames: ${frames}/${min}${width && height ? `, latest ${width}x${height}` : ''}${
        dropped ? `, dropped ${dropped}` : ''
      }`,
    scanDebugError: (reason) => `Error: ${reason}`,
    authUsernameLabel: 'Email',
    authPasswordLabel: 'Password',
    authSignInButton: 'Sign in',
    authSignUpButton: 'Create account',
    authSignOutButton: 'Sign out',
    authLocalModeStatus: 'Using local model API mode.',
    authCloudSignedOutStatus: 'Cloud mode: sign in or create account to manage your model library.',
    authCloudSignedInStatus: (email) => `Cloud mode: signed in as ${email}.`,
    uploadInProgress: 'Uploading model...',
    uploadSuccess: (name) => `Model added: ${name}.`,
    uploadFail: (reason) => `Upload failed: ${reason}`,
    wheelDisplayFail: (reason) => `Could not show fitted wheels: ${reason}`,
    renameInProgress: 'Renaming model...',
    renameSuccess: (name) => `Model renamed to ${name}.`,
    renameFail: (reason) => `Rename failed: ${reason}`,
    renameEmptyName: 'Enter a model name first.',
    renameDefaultBlocked: 'Default model cannot be renamed.',
    deleteInProgress: 'Deleting model...',
    deleteSuccess: (name) => `Model deleted: ${name}.`,
    deleteFail: (reason) => `Delete failed: ${reason}`,
    deleteDefaultBlocked: 'Default model cannot be deleted.',
    deleteConfirm: (name) => `Delete model "${name}"?`,
    authRequired: 'Sign in with email/password to manage cloud models.',
    authSignInInProgress: 'Signing in...',
    authSignInSuccess: 'Signed in successfully.',
    authSignInFail: (reason) => `Sign-in failed: ${reason}`,
    authSignUpInProgress: 'Creating account...',
    authSignUpSuccess: 'Account created and signed in.',
    authSignUpFail: (reason) => `Create account failed: ${reason}`,
    authSignUpNeedsVerification: 'Account created. Confirm your email once, then sign in with email and password.',
    authSignOutSuccess: 'Signed out successfully.',
    authSignOutFail: (reason) => `Sign-out failed: ${reason}`,
    authUsernameMissing: 'Enter your email first.',
    authUsernameInvalid: 'Enter a valid email address.',
    authPasswordMissing: 'Enter your password first.',
    authPasswordTooShort: (minLen) => `Password must be at least ${minLen} characters.`,
    uploadUnavailable:
      'Model upload unavailable. Configure Supabase or start the local model server.',
    noFileSelected: 'Select a .glb file first.',
    invalidFileType: 'Only .glb files are supported.',
    uploadTooLarge: (maxMb) => `File is too large. Max size is ${maxMb}MB.`,
    providerLocal: 'Local storage mode',
    providerCloud: 'Supabase cloud mode',
    cloudLibraryLoadFail: (reason) => `Cloud models failed to load: ${reason}`
  },
  lt: {
    title: 'Automobiliu Ekspozicija',
    home: 'Pradzia',
    pauseRotation: 'Pristabdyti sukimą',
    resumeRotation: 'Tęsti sukimą',
    toggleAriaLabel: 'Pakeisti kalba',
    loading: 'Kraunama 3D automobiliu ekspozicija...',
    checkpoint2: (target) => `Patikros taskas 2/4: Scena parengta. Ikeliamas ${target}...`,
    checkpoint3Success: (name) => `Patikros taškas 3/4: Įkeltas modelis ${name}.`,
    checkpoint3Fail: (name) => `Patikros taskas 3/4 nepavyko: nepavyko ikelti ${name}.`,
    checkpoint4: 'Patikros taskas 4/4: Atvaizdavimas veikia.',
    defaultModelName: 'Numatytas automobilis',
    modelPanelTitle: 'Modeliu biblioteka',
    modelSelectLabel: 'Aktyvus modelis',
    modelUploadLabel: 'Ikelti .glb modeli',
    modelRenameLabel: 'Modelio pavadinimas',
    modelOriginLabel: 'Modelio kilme',
    modelOriginDefault: 'Originalus duomenu bazes modelis',
    modelOriginLocalUpload: 'Vietinis ikelimas',
    modelOriginPhotogrammetry: 'Fotogrametrijos skenavimas',
    modelOriginExternalPhotogrammetry: 'Isorinis fotogrametrijos skenavimas',
    modelOriginCloudUploadUnknown: 'Supabase ikelimas',
    modelOriginUploadedByYou: 'Ikelta jusu',
    modelOriginUploadedByUser: (user) => `Ikelta naudotojo ${user}`,
    modelOriginUnavailable: 'Kilme nezinoma',
    renamePlaceholder: 'Pasirinkite ikelta modeli',
    uploadButton: 'Prideti modeli',
    renameButton: 'Pervadinti modeli',
    deleteButton: 'Istrinti modeli',
    scanOpenButton: 'Skenuoti kamera',
    scanPanelTitle: 'Fotogrametrijos skenavimas',
    scanStartCameraButton: 'Ijungti kamera',
    scanRecordButton: 'Pradeti irasa',
    scanStopButton: 'Stabdyti',
    scanSubmitButton: 'Kurti zemo detalumo modeli',
    scanCloseButton: 'Uzdaryti',
    scanProgressLabel: 'Skenavimo eiga',
    scanFramesValue: (count) => `${count} kadrai`,
    scanDurationValue: (seconds) => `${seconds}s`,
    scanInstructionIdle: 'Laikykite objekta centre ir ijunkite kamera.',
    scanInstructionReady: 'Laikykite objekta centre, tada irasykite persidengiancius vaizdus.',
    scanInstructionFront: 'Priekis: visas objektas turi buti kadre.',
    scanInstructionRight: 'Letai judekite aplink desine puse, islaikydami persidengima.',
    scanInstructionBack: 'Galo kampas: islaikykite pastovu atstuma.',
    scanInstructionLeft: 'Letai judekite aplink kaire puse, islaikydami persidengima.',
    scanInstructionFinish: 'Grizkite prie priekio ir sustabdykite.',
    scanStatusIdle: 'Galima pradeti.',
    scanCameraRequest: 'Prasoma prieigos prie kameros...',
    scanCameraReady: 'Kamera parengta.',
    scanCameraUnavailable: 'Kamera sioje narsykleje nepasiekiama.',
    scanCameraFail: (reason) => `Kameros klaida: ${reason}`,
    scanRecording: 'Skenavimas irasomas...',
    scanRecordingStopped: (frames) => `Irasyta kadru: ${frames}.`,
    scanTooFewFrames: (min) => `Pries kuriant modeli uzfiksuokite bent ${min} kadrus.`,
    scanPhotogrammetryInProgress: 'Kuriamas fotogrametrijos modelis...',
    scanPhotogrammetryWaiting: (seconds) => `Nuotraukos vis dar derinamos (${seconds}s)...`,
    scanPhotogrammetrySuccess: (name) => `Modelis sukurtas: ${name}.`,
    scanPhotogrammetryFail: (reason) => `Fotogrametrija nepavyko: ${reason}`,
    scanDebugStageIdle: 'Etapas: laukia',
    scanDebugStageCamera: 'Etapas: kamera paruosta',
    scanDebugStageRecording: 'Etapas: irasoma',
    scanDebugStageReady: 'Etapas: galima kurti',
    scanDebugStageSubmitting: 'Etapas: kuriamas modelis',
    scanDebugActionStartCamera: 'Veiksmas: ijunkite kamera',
    scanDebugActionRecord: 'Veiksmas: letai apeikite pilna rata',
    scanDebugActionStop: 'Veiksmas: spauskite Stabdyti, kai uztenka persidengimo',
    scanDebugActionBuild: 'Veiksmas: spauskite Kurti zemo detalumo modeli',
    scanDebugActionWait: 'Veiksmas: laikykite si puslapi atidaryta',
    scanDebugActionFix: 'Veiksmas: sutvarkykite zemiau parodyta pranesima',
    scanDebugDetail: (frames, min, width, height, dropped) =>
      `Kadrai: ${frames}/${min}${width && height ? `, paskutinis ${width}x${height}` : ''}${
        dropped ? `, praleista ${dropped}` : ''
      }`,
    scanDebugError: (reason) => `Klaida: ${reason}`,
    authUsernameLabel: 'El. pastas',
    authPasswordLabel: 'Slaptazodis',
    authSignInButton: 'Prisijungti',
    authSignUpButton: 'Sukurti paskyra',
    authSignOutButton: 'Atsijungti',
    authLocalModeStatus: 'Naudojamas vietinis modeliu API rezimas.',
    authCloudSignedOutStatus: 'Debesies rezimas: prisijunkite arba susikurkite paskyra modeliams valdyti.',
    authCloudSignedInStatus: (email) => `Debesies rezimas: prisijungta kaip ${email}.`,
    uploadInProgress: 'Ikeliamas modelis...',
    uploadSuccess: (name) => `Modelis pridetas: ${name}.`,
    uploadFail: (reason) => `Ikelimas nepavyko: ${reason}`,
    wheelDisplayFail: (reason) => `Nepavyko parodyti pritaikytų ratų: ${reason}`,
    renameInProgress: 'Modelis pervadinamas...',
    renameSuccess: (name) => `Modelis pervadintas i ${name}.`,
    renameFail: (reason) => `Pervadinti nepavyko: ${reason}`,
    renameEmptyName: 'Pirma irasykite modelio pavadinima.',
    renameDefaultBlocked: 'Numatyto modelio pervadinti negalima.',
    deleteInProgress: 'Modelis trinamas...',
    deleteSuccess: (name) => `Modelis istrintas: ${name}.`,
    deleteFail: (reason) => `Istrinti nepavyko: ${reason}`,
    deleteDefaultBlocked: 'Numatyto modelio istrinti negalima.',
    deleteConfirm: (name) => `Istrinti modeli "${name}"?`,
    authRequired: 'Prisijunkite su el. pastu ir slaptazodziu debesies modeliams valdyti.',
    authSignInInProgress: 'Jungiamasi...',
    authSignInSuccess: 'Sekmingai prisijungta.',
    authSignInFail: (reason) => `Prisijungti nepavyko: ${reason}`,
    authSignUpInProgress: 'Kuriama paskyra...',
    authSignUpSuccess: 'Paskyra sukurta ir prisijungta.',
    authSignUpFail: (reason) => `Sukurti paskyros nepavyko: ${reason}`,
    authSignUpNeedsVerification:
      'Paskyra sukurta. Patvirtinkite el. pasta viena karta, tada prisijunkite su el. pastu ir slaptazodziu.',
    authSignOutSuccess: 'Sekmingai atsijungta.',
    authSignOutFail: (reason) => `Atsijungti nepavyko: ${reason}`,
    authUsernameMissing: 'Pirma irasykite el. pasta.',
    authUsernameInvalid: 'Iveskite teisinga el. pasto adresa.',
    authPasswordMissing: 'Pirma irasykite slaptazodi.',
    authPasswordTooShort: (minLen) => `Slaptazodis turi buti bent ${minLen} simboliu.`,
    uploadUnavailable:
      'Modeliu ikelimas nepasiekiamas. Sukonfiguruokite Supabase arba paleiskite vietini modeliavimo serveri.',
    noFileSelected: 'Pirma pasirinkite .glb faila.',
    invalidFileType: 'Palaikomi tik .glb failai.',
    uploadTooLarge: (maxMb) => `Failas per didelis. Didziausias dydis ${maxMb}MB.`,
    providerLocal: 'Vietines saugyklos rezimas',
    providerCloud: 'Supabase debesies rezimas',
    cloudLibraryLoadFail: (reason) => `Nepavyko uzkrauti debesies modeliu: ${reason}`
  }
};

const defaultModel = {
  id: defaultModelId,
  name: 'Default Car',
  path: defaultModelPath,
  source: 'default'
};

const canvas = document.querySelector('#showroom');
const status = document.querySelector('#status');
const homeLink = document.querySelector('#home-link');
const langToggle = document.querySelector('#lang-toggle');
const rotationToggle = document.querySelector('#rotation-toggle');
const rotationLabel = document.querySelector('#rotation-label');
const rotationPreferenceKey = 'showroom-rotation';
let rotationEnabled = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
try {
  const preference = localStorage.getItem(rotationPreferenceKey);
  if (preference === 'on' || preference === 'off') rotationEnabled = preference === 'on';
} catch {
  // Keep the default when browser storage is unavailable.
}
const modelPanelTitle = document.querySelector('#model-panel-title');
const modelSelectLabel = document.querySelector('#model-select-label');
const modelOriginLabel = document.querySelector('#model-origin-label');
const modelOriginValue = document.querySelector('#model-origin-value');
const modelUploadLabel = document.querySelector('#model-upload-label');
const modelRenameLabel = document.querySelector('#model-rename-label');
const modelSelect = document.querySelector('#model-select');
const uploadForm = document.querySelector('#upload-form');
const renameForm = document.querySelector('#rename-form');
const modelFileInput = document.querySelector('#model-file');
const modelNameInput = document.querySelector('#model-name-input');
const uploadButton = document.querySelector('#upload-button');
const renameButton = document.querySelector('#rename-button');
const deleteButton = document.querySelector('#delete-button');
const modelFeedback = document.querySelector('#model-feedback');
const scanOpenButton = document.querySelector('#scan-open-button');
const scanPanel = document.querySelector('#scan-panel');
const scanPanelTitle = document.querySelector('#scan-panel-title');
const scanVideo = document.querySelector('#scan-video');
const scanInstruction = document.querySelector('#scan-instruction');
const scanProgress = document.querySelector('#scan-progress');
const scanStatus = document.querySelector('#scan-status');
const scanFrameCount = document.querySelector('#scan-frame-count');
const scanDuration = document.querySelector('#scan-duration');
const scanDebugStage = document.querySelector('#scan-debug-stage');
const scanDebugAction = document.querySelector('#scan-debug-action');
const scanDebugDetail = document.querySelector('#scan-debug-detail');
const scanDebugError = document.querySelector('#scan-debug-error');
const scanStartCameraButton = document.querySelector('#scan-start-camera-button');
const scanRecordButton = document.querySelector('#scan-record-button');
const scanStopButton = document.querySelector('#scan-stop-button');
const scanSubmitButton = document.querySelector('#scan-submit-button');
const scanCloseButton = document.querySelector('#scan-close-button');
const authSection = document.querySelector('#auth-section');
const authStatus = document.querySelector('#auth-status');
const authForm = document.querySelector('#auth-form');
const authUsernameLabel = document.querySelector('#auth-username-label');
const authPasswordLabel = document.querySelector('#auth-password-label');
const authUsernameInput = document.querySelector('#auth-username');
const authPasswordInput = document.querySelector('#auth-password');
const authSignInButton = document.querySelector('#auth-sign-in-button');
const authSignUpButton = document.querySelector('#auth-sign-up-button');
const authSignOutButton = document.querySelector('#auth-sign-out-button');

const supabaseClient = supabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : null;

let statusKey = 'loading';
let statusMeta = '';
let feedbackKey = '';
let feedbackMeta = '';
let availableModels = [defaultModel];
let selectedModelId = params.get('model') || defaultModelId;
let activeModelRoot = null;
let activeModelId = null;
let fittedVehicleRoot = null;
let fittedOperation = 0;
const fittedControl = document.getElementById('fitted-wheels-control');
const fittedToggle = document.getElementById('fitted-wheels-toggle');
let uploadApiAvailable = true;
let supabaseSession = null;
let providerMode = supabaseConfigured ? 'supabase' : 'local';
let loadSequence = 0;
let supabaseSupportsUploaderEmail = null;
let scanStream = null;
let scanMediaRecorder = null;
let scanVideoChunks = [];
let scanVideoBlob = null;
let scanFrames = [];
let scanDroppedFrameCount = 0;
let scanIsOpen = false;
let scanIsRecording = false;
let scanIsSubmitting = false;
let scanStartedAt = 0;
let scanElapsedMs = 0;
let scanFrameTimerId = null;
let scanProgressTimerId = null;
let scanAutoStopTimerId = null;
let scanInstructionKey = 'scanInstructionIdle';
let scanStatusKey = 'scanStatusIdle';
let scanStatusMeta = '';
let photogrammetryResultBaseUrl = window.location.href;

function isDefaultModel(model) {
  if (!model) return true;
  return model.id === defaultModelId || model.source === 'default';
}

function getModelDisplayName(model) {
  if (!model) return i18n[currentLang].defaultModelName;
  return isDefaultModel(model) ? i18n[currentLang].defaultModelName : model.name;
}

function getStatusText(lang, key, meta) {
  const t = i18n[lang];
  if (key === 'checkpoint2') return t.checkpoint2(meta);
  if (key === 'checkpoint3Success') return t.checkpoint3Success(meta);
  if (key === 'checkpoint3Fail') return t.checkpoint3Fail(meta);
  if (key === 'checkpoint4') return t.checkpoint4;
  return t.loading;
}

function getFeedbackText(lang, key, meta) {
  const t = i18n[lang];

  if (key === 'uploadInProgress') return t.uploadInProgress;
  if (key === 'uploadSuccess') return t.uploadSuccess(meta);
  if (key === 'uploadFail') return t.uploadFail(meta);
  if (key === 'wheelDisplayFail') return t.wheelDisplayFail(meta);
  if (key === 'renameInProgress') return t.renameInProgress;
  if (key === 'renameSuccess') return t.renameSuccess(meta);
  if (key === 'renameFail') return t.renameFail(meta);
  if (key === 'renameEmptyName') return t.renameEmptyName;
  if (key === 'renameDefaultBlocked') return t.renameDefaultBlocked;
  if (key === 'deleteInProgress') return t.deleteInProgress;
  if (key === 'deleteSuccess') return t.deleteSuccess(meta);
  if (key === 'deleteFail') return t.deleteFail(meta);
  if (key === 'deleteDefaultBlocked') return t.deleteDefaultBlocked;
  if (key === 'authRequired') return t.authRequired;
  if (key === 'authSignInInProgress') return t.authSignInInProgress;
  if (key === 'authSignInSuccess') return t.authSignInSuccess;
  if (key === 'authSignInFail') return t.authSignInFail(meta);
  if (key === 'authSignUpInProgress') return t.authSignUpInProgress;
  if (key === 'authSignUpSuccess') return t.authSignUpSuccess;
  if (key === 'authSignUpFail') return t.authSignUpFail(meta);
  if (key === 'authSignUpNeedsVerification') return t.authSignUpNeedsVerification;
  if (key === 'authSignOutSuccess') return t.authSignOutSuccess;
  if (key === 'authSignOutFail') return t.authSignOutFail(meta);
  if (key === 'authUsernameMissing') return t.authUsernameMissing;
  if (key === 'authUsernameInvalid') return t.authUsernameInvalid;
  if (key === 'authPasswordMissing') return t.authPasswordMissing;
  if (key === 'authPasswordTooShort') return t.authPasswordTooShort(meta);
  if (key === 'uploadUnavailable') return t.uploadUnavailable;
  if (key === 'cloudLibraryLoadFail') return t.cloudLibraryLoadFail(meta);
  if (key === 'noFileSelected') return t.noFileSelected;
  if (key === 'invalidFileType') return t.invalidFileType;
  if (key === 'uploadTooLarge') return t.uploadTooLarge(meta);

  return '';
}

function setStatus(nextStatusKey, meta = '') {
  statusKey = nextStatusKey;
  statusMeta = meta;
  if (status) {
    status.textContent = getStatusText(currentLang, statusKey, statusMeta);
  }
}

function setFeedback(nextFeedbackKey, meta = '') {
  feedbackKey = nextFeedbackKey;
  feedbackMeta = meta;
  if (modelFeedback) {
    modelFeedback.textContent = getFeedbackText(currentLang, feedbackKey, feedbackMeta);
  }
}

function clearFeedback() {
  feedbackKey = '';
  feedbackMeta = '';
  if (modelFeedback) {
    modelFeedback.textContent = '';
  }
}

function getScanText(lang, key, meta) {
  const text = i18n[lang][key];
  if (typeof text === 'function') {
    return text(meta);
  }
  return text || '';
}

function setScanInstruction(nextInstructionKey, meta = '') {
  scanInstructionKey = nextInstructionKey;
  if (scanInstruction) {
    scanInstruction.textContent = getScanText(currentLang, scanInstructionKey, meta);
  }
}

function setScanStatus(nextStatusKey, meta = '') {
  scanStatusKey = nextStatusKey;
  scanStatusMeta = meta;
  if (scanStatus) {
    scanStatus.textContent = getScanText(currentLang, scanStatusKey, scanStatusMeta);
  }
  updateScanDebug();
}

function updateScanStats() {
  if (scanFrameCount) {
    scanFrameCount.textContent = i18n[currentLang].scanFramesValue(scanFrames.length);
  }

  if (scanDuration) {
    const seconds = Math.ceil(scanElapsedMs / 1000);
    scanDuration.textContent = i18n[currentLang].scanDurationValue(seconds);
  }

  updateScanDebug();
}

function getScanBlockingErrorText() {
  const blockingStatusKeys = new Set([
    'authRequired',
    'scanCameraUnavailable',
    'scanCameraFail',
    'scanPhotogrammetryFail',
    'scanTooFewFrames'
  ]);

  if (!blockingStatusKeys.has(scanStatusKey)) {
    return '';
  }

  return getScanText(currentLang, scanStatusKey, scanStatusMeta);
}

function getScanDebugState() {
  const errorText = getScanBlockingErrorText();

  if (errorText) {
    return {
      stageKey: scanIsSubmitting ? 'scanDebugStageSubmitting' : 'scanDebugStageIdle',
      actionKey: 'scanDebugActionFix',
      errorText
    };
  }

  if (scanIsSubmitting) {
    return {
      stageKey: 'scanDebugStageSubmitting',
      actionKey: 'scanDebugActionWait',
      errorText: ''
    };
  }

  if (scanIsRecording) {
    return {
      stageKey: 'scanDebugStageRecording',
      actionKey: 'scanDebugActionStop',
      errorText: ''
    };
  }

  if (scanFrames.length >= scanMinimum()) {
    return {
      stageKey: 'scanDebugStageReady',
      actionKey: 'scanDebugActionBuild',
      errorText: ''
    };
  }

  if (scanStream) {
    return {
      stageKey: 'scanDebugStageCamera',
      actionKey: 'scanDebugActionRecord',
      errorText: ''
    };
  }

  return {
    stageKey: 'scanDebugStageIdle',
    actionKey: 'scanDebugActionStartCamera',
    errorText: ''
  };
}

function updateScanDebug() {
  const t = i18n[currentLang];
  const latestFrame = scanFrames[scanFrames.length - 1];
  const debugState = getScanDebugState();

  if (scanDebugStage) {
    scanDebugStage.textContent = t[debugState.stageKey];
  }

  if (scanDebugAction) {
    scanDebugAction.textContent = t[debugState.actionKey];
  }

  if (scanDebugDetail) {
    scanDebugDetail.textContent = t.scanDebugDetail(
      scanFrames.length,
      scanMinimum(),
      latestFrame?.width || 0,
      latestFrame?.height || 0,
      scanDroppedFrameCount
    );
  }

  if (scanDebugError) {
    scanDebugError.hidden = !debugState.errorText;
    scanDebugError.textContent = debugState.errorText ? t.scanDebugError(debugState.errorText) : '';
  }
}

function updateScanControls() {
  const cameraSupported = Boolean(navigator.mediaDevices?.getUserMedia);
  const hasCamera = Boolean(scanStream);
  const hasEnoughFrames = scanFrames.length >= scanMinimum();

  if (scanStartCameraButton) {
    scanStartCameraButton.disabled = !pipelineCameraAvailable || scanIsSubmitting || scanIsRecording || hasCamera || !cameraSupported;
  }

  if (scanRecordButton) {
    scanRecordButton.disabled = !pipelineCameraAvailable || scanIsSubmitting || scanIsRecording || !hasCamera;
  }

  if (scanStopButton) {
    scanStopButton.disabled = !scanIsRecording;
  }

  if (scanSubmitButton) {
    scanSubmitButton.disabled = !pipelineCameraAvailable || scanIsSubmitting || scanIsRecording || !hasEnoughFrames;
  }

  if (scanCloseButton) {
    scanCloseButton.disabled = scanIsSubmitting;
  }
}

function resetScanCaptureState() {
  scanMediaRecorder = null;
  scanVideoChunks = [];
  scanVideoBlob = null;
  scanFrames = [];
  scanDroppedFrameCount = 0;
  scanElapsedMs = 0;
  scanStartedAt = 0;

  if (scanProgress) {
    scanProgress.value = 0;
  }

  updateScanStats();
  updateScanControls();
}

function updateUrlState() {
  params.set('lang', currentLang);
  if (selectedModelId === defaultModelId) {
    params.delete('model');
  } else {
    params.set('model', selectedModelId);
  }

  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  history.replaceState(null, '', nextUrl);
}

function setUploadControlsEnabled(enabled) {
  if (modelFileInput) {
    modelFileInput.disabled = !enabled;
  }

  if (uploadButton) {
    uploadButton.disabled = !enabled;
  }
}

function setModelActionsEnabled(enabled) {
  if (modelNameInput) {
    modelNameInput.disabled = !enabled;
  }

  if (renameButton) {
    renameButton.disabled = !enabled;
  }

  if (deleteButton) {
    deleteButton.disabled = !enabled;
  }
}

function getModelById(id) {
  return availableModels.find((model) => model.id === id);
}

function getModelProviderLabel() {
  const t = i18n[currentLang];
  return providerMode === 'supabase' ? t.providerCloud : t.providerLocal;
}

function getModelOriginText(model) {
  const t = i18n[currentLang];
  if (!model) return t.modelOriginUnavailable;
  if (isDefaultModel(model)) return t.modelOriginDefault;
  if (model.source === 'external-photogrammetry') return t.modelOriginExternalPhotogrammetry;
  if (model.source === 'photogrammetry') return t.modelOriginPhotogrammetry;

  const currentUsername = getSessionUsername(supabaseSession);
  const uploadedBy = normalizeUsername(model.uploadedByEmail || model.uploadedBy || '');
  if (uploadedBy) {
    if (currentUsername && uploadedBy === currentUsername) {
      return t.modelOriginUploadedByYou;
    }
    return t.modelOriginUploadedByUser(uploadedBy);
  }

  if (
    providerMode === 'supabase' &&
    model.userId &&
    supabaseSession?.user?.id &&
    model.userId === supabaseSession.user.id
  ) {
    return t.modelOriginUploadedByYou;
  }

  return providerMode === 'supabase' ? t.modelOriginCloudUploadUnknown : t.modelOriginLocalUpload;
}

function updateModelOriginUi() {
  const t = i18n[currentLang];

  if (modelOriginLabel) {
    modelOriginLabel.textContent = t.modelOriginLabel;
  }

  if (modelOriginValue) {
    const selectedModel = getModelById(selectedModelId);
    modelOriginValue.textContent = getModelOriginText(selectedModel);
  }
}

function updateAuthUi() {
  if (!authSection || !authStatus) return;

  if (!supabaseConfigured) {
    authStatus.textContent = i18n[currentLang].authLocalModeStatus;
    if (authForm) {
      authForm.hidden = true;
    }
    if (authSignOutButton) {
      authSignOutButton.hidden = true;
      authSignOutButton.disabled = true;
    }
    return;
  }

  if (supabaseSession?.user) {
    const username = getSessionUsername(supabaseSession) || 'user';
    authStatus.textContent = i18n[currentLang].authCloudSignedInStatus(username);
    if (authForm) {
      authForm.hidden = true;
    }
    if (authSignOutButton) {
      authSignOutButton.hidden = false;
      authSignOutButton.disabled = false;
      authSignOutButton.textContent = i18n[currentLang].authSignOutButton;
    }
    return;
  }

  authStatus.textContent = i18n[currentLang].authCloudSignedOutStatus;
  if (authForm) {
    authForm.hidden = false;
  }
  if (authSignOutButton) {
    authSignOutButton.hidden = true;
    authSignOutButton.disabled = true;
  }
}

function syncModelActions() {
  const selectedModel = getModelById(selectedModelId);
  const hasAuthenticatedSession = !supabaseConfigured || Boolean(supabaseSession?.user);
  const isExternalModel = selectedModel?.source === 'external-photogrammetry';
  const canManage =
    uploadApiAvailable && hasAuthenticatedSession && !!selectedModel && !isDefaultModel(selectedModel) && !isExternalModel;

  if (modelSelect) {
    modelSelect.disabled = availableModels.length < 2;
  }

  setModelActionsEnabled(canManage);
  updateScanControls();

  if (modelNameInput) {
    modelNameInput.placeholder = i18n[currentLang].renamePlaceholder;
    modelNameInput.value = canManage ? selectedModel.name : '';
  }

  updateModelOriginUi();
  modelPipelines?.render();
}

function applyLanguage() {
  const t = i18n[currentLang];
  document.documentElement.lang = currentLang;
  document.title = t.title;

  if (homeLink) {
    const homeUrl = new URL(homeLink.href);
    homeUrl.searchParams.set('lang', currentLang);
    homeLink.href = homeUrl.toString();
    homeLink.textContent = t.home;
  }

  if (langToggle) {
    langToggle.textContent = currentLang === 'en' ? 'LT' : 'EN';
    langToggle.setAttribute('aria-label', t.toggleAriaLabel);
  }
  updateRotationButton();

  if (modelPanelTitle) {
    modelPanelTitle.textContent = `${t.modelPanelTitle} (${getModelProviderLabel()})`;
  }

  if (modelSelectLabel) {
    modelSelectLabel.textContent = t.modelSelectLabel;
  }

  if (modelUploadLabel) {
    modelUploadLabel.textContent = t.modelUploadLabel;
  }

  if (modelRenameLabel) {
    modelRenameLabel.textContent = t.modelRenameLabel;
  }

  if (authUsernameLabel) {
    authUsernameLabel.textContent = t.authUsernameLabel;
  }

  if (authPasswordLabel) {
    authPasswordLabel.textContent = t.authPasswordLabel;
  }

  if (uploadButton) {
    uploadButton.textContent = t.uploadButton;
  }

  if (renameButton) {
    renameButton.textContent = t.renameButton;
  }

  if (deleteButton) {
    deleteButton.textContent = t.deleteButton;
  }

  if (scanOpenButton) {
    scanOpenButton.textContent = t.scanOpenButton;
  }

  if (scanPanelTitle) {
    scanPanelTitle.textContent = t.scanPanelTitle;
  }

  if (scanStartCameraButton) {
    scanStartCameraButton.textContent = t.scanStartCameraButton;
  }

  if (scanRecordButton) {
    scanRecordButton.textContent = t.scanRecordButton;
  }

  if (scanStopButton) {
    scanStopButton.textContent = t.scanStopButton;
  }

  if (scanSubmitButton) {
    scanSubmitButton.textContent = t.scanSubmitButton;
  }

  if (scanCloseButton) {
    scanCloseButton.textContent = t.scanCloseButton;
  }

  if (scanProgress) {
    scanProgress.setAttribute('aria-label', t.scanProgressLabel);
  }

  if (authSignInButton) {
    authSignInButton.textContent = t.authSignInButton;
  }

  if (authSignUpButton) {
    authSignUpButton.textContent = t.authSignUpButton;
  }

  if (authSignOutButton) {
    authSignOutButton.textContent = t.authSignOutButton;
  }

  if (modelFileInput) {
    modelFileInput.setAttribute('aria-label', t.modelUploadLabel);
  }

  if (modelNameInput) {
    modelNameInput.setAttribute('aria-label', t.modelRenameLabel);
  }

  if (authUsernameInput) {
    authUsernameInput.setAttribute('aria-label', t.authUsernameLabel);
  }

  if (authPasswordInput) {
    authPasswordInput.setAttribute('aria-label', t.authPasswordLabel);
  }

  renderModelOptions();
  syncModelActions();
  updateAuthUi();
  setScanInstruction(scanInstructionKey);
  setScanStatus(scanStatusKey, scanStatusMeta);
  updateScanStats();
  setStatus(statusKey, statusMeta);

  if (feedbackKey) {
    setFeedback(feedbackKey, feedbackMeta);
  }
}

function updateRotationButton() {
  const labels = i18n[currentLang];
  rotationToggle.dataset.spinning = String(rotationEnabled);
  rotationLabel.textContent = rotationEnabled ? labels.pauseRotation : labels.resumeRotation;
}

function disposeVehicle(root) {
  if (!root) return;
  turntableGroup.remove(root);
  root.traverse((node) => {
    if (!node.isMesh) return;

    if (node.geometry) {
      node.geometry.dispose();
    }

    if (Array.isArray(node.material)) {
      for (const material of node.material) {
        material.dispose();
      }
      return;
    }

    if (node.material) {
      node.material.dispose();
    }
  });
}

function removeActiveModel() {
  fittedOperation += 1;
  disposeVehicle(fittedVehicleRoot);
  fittedVehicleRoot = null;
  fittedControl.hidden = true;
  fittedToggle.checked = false;
  disposeVehicle(activeModelRoot);
  activeModelRoot = null;
  activeModelId = null;
}

function fittedPreference(id, value) {
  const key = `showroom-fitted-wheels:${id}`;
  try {
    if (value !== undefined) localStorage.setItem(key, value ? 'fitted' : 'original');
    return localStorage.getItem(key) !== 'original';
  } catch {
    return value ?? true;
  }
}

async function renderFittedVehicle() {
  const operation = ++fittedOperation;
  const original = activeModelRoot;
  const model = getModelById(activeModelId);
  if (!original || !model) return;
  if (!fittedToggle.checked || fittedVehicleRoot) {
    original.visible = !fittedToggle.checked;
    if (fittedVehicleRoot) fittedVehicleRoot.visible = fittedToggle.checked;
    return;
  }
  try {
    const file = await modelPipelines.getFittedVehicle(model);
    if (!file) throw new Error('The fitted vehicle is unavailable.');
    if (operation !== fittedOperation) return;
    const { scene } = await loader.parseAsync(await file.arrayBuffer(), '');
    if (operation !== fittedOperation) {
      disposeVehicle(scene);
      return;
    }
    scene.position.copy(original.position);
    scene.quaternion.copy(original.quaternion);
    scene.scale.copy(original.scale);
    scene.traverse(node => {
      if (node.isMesh) node.receiveShadow = node.castShadow = true;
    });
    fittedVehicleRoot = scene;
    original.visible = false;
    turntableGroup.add(scene);
  } catch (failure) {
    if (operation !== fittedOperation) return;
    fittedToggle.checked = false;
    original.visible = true;
    setFeedback('wheelDisplayFail', failure.message);
  }
}

async function syncFittedVehicle(model, applied = false) {
  if (activeModelId !== model.id) return;
  const operation = ++fittedOperation;
  disposeVehicle(fittedVehicleRoot);
  fittedVehicleRoot = null;
  activeModelRoot.visible = true;
  fittedToggle.checked = false;
  fittedControl.hidden = true;
  try {
    const exists = applied || await modelPipelines.hasFittedVehicle(model);
    if (!exists || operation !== fittedOperation || activeModelId !== model.id) return;
    fittedControl.hidden = false;
    fittedToggle.checked = applied ? fittedPreference(model.id, true) : fittedPreference(model.id);
    await renderFittedVehicle();
  } catch (failure) {
    if (operation === fittedOperation) setFeedback('wheelDisplayFail', failure.message);
  }
}

fittedToggle.addEventListener('change', () => {
  if (!activeModelId) return;
  fittedPreference(activeModelId, fittedToggle.checked);
  void renderFittedVehicle();
});

function normalizeModel(model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);

  const maxAxis = Math.max(size.x, size.y, size.z);
  if (maxAxis > 0) {
    const targetSize = 2.2;
    const scale = targetSize / maxAxis;
    model.scale.setScalar(scale);
    box.setFromObject(model);
  }

  const center = new THREE.Vector3();
  box.getCenter(center);
  model.position.sub(center);

  box.setFromObject(model);
  model.position.y -= box.min.y;
  model.position.y += 0.01;

  model.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
}

function renderModelOptions() {
  if (!modelSelect) return;

  const hasSelectedModel = availableModels.some((model) => model.id === selectedModelId);

  modelSelect.innerHTML = '';

  for (const model of availableModels) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = getModelDisplayName(model);
    modelSelect.appendChild(option);
  }

  modelSelect.value = hasSelectedModel ? selectedModelId : defaultModelId;
}

function normalizeModelName(value) {
  return value.trim().replace(/\s+/g, ' ').slice(0, maxModelNameLength);
}

function toFileSlug(fileName) {
  const base = fileName.replace(/\.glb$/i, '').toLowerCase();
  const slug = base.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'model';
}

function randomSuffix() {
  return Math.random().toString(16).slice(2, 10);
}

function isGlbFile(file) {
  return file.name.toLowerCase().endsWith('.glb');
}

function normalizeUsername(rawValue) {
  return rawValue.trim().toLowerCase();
}

function isValidUsername(username) {
  return emailPattern.test(username);
}

function getSessionUsername(session) {
  return (session?.user?.email || '').trim().toLowerCase();
}

function isMissingSupabaseColumn(error, columnName) {
  if (!error || !columnName) return false;
  const errorCode = String(error.code || '').trim();
  const errorMessage = String(error.message || '').toLowerCase();
  return errorCode === '42703' && errorMessage.includes(columnName.toLowerCase());
}

function extractApiError(payload, statusCode) {
  if (payload && typeof payload.error === 'string') {
    return payload.error;
  }

  return `HTTP ${statusCode}`;
}

function getModelFileExtension(assetPath) {
  const cleanPath = String(assetPath || '').split(/[?#]/)[0].toLowerCase();
  const dotIndex = cleanPath.lastIndexOf('.');
  return dotIndex >= 0 ? cleanPath.slice(dotIndex + 1) : '';
}

function getModelFormat(modelEntry, assetPath) {
  const explicitFormat = String(modelEntry?.format || '').toLowerCase();
  if (explicitFormat === 'obj' || explicitFormat === 'glb' || explicitFormat === 'gltf') {
    return explicitFormat;
  }

  const extension = getModelFileExtension(assetPath || modelEntry?.path || modelEntry?.storagePath);
  if (extension === 'obj' || extension === 'glb' || extension === 'gltf') {
    return extension;
  }

  return 'glb';
}

function hasDirectModelPath(model) {
  return typeof model?.path === 'string' && Boolean(model.path.trim());
}

function hasSupabaseStoragePath(model) {
  return typeof model?.storagePath === 'string' && Boolean(model.storagePath.trim());
}

function shouldUseSupabaseModelApi(model) {
  return hasSupabaseStoragePath(model);
}

function getObjMaterialUrl(assetPath) {
  const url = new URL(assetPath, window.location.href);
  url.search = '';
  url.hash = '';
  url.pathname = url.pathname.replace(/\.obj$/i, '.mtl');
  return url.toString();
}

function getAssetDirectoryUrl(assetPath) {
  const url = new URL(assetPath, window.location.href);
  url.search = '';
  url.hash = '';
  const lastSlash = url.pathname.lastIndexOf('/');
  url.pathname = lastSlash >= 0 ? url.pathname.slice(0, lastSlash + 1) : '/';
  return url.toString();
}

function getAssetFileName(assetPath) {
  const url = new URL(assetPath, window.location.href);
  const parts = url.pathname.split('/');
  return parts[parts.length - 1] || '';
}

async function loadObjAsset(assetPath) {
  try {
    const materialUrl = getObjMaterialUrl(assetPath);
    const materials = await mtlLoader.loadAsync(materialUrl);
    materials.preload();
    objLoader.setMaterials(materials);
    objLoader.setPath(getAssetDirectoryUrl(assetPath));
    return objLoader.loadAsync(getAssetFileName(assetPath));
  } catch (error) {
    console.warn('OBJ material load failed; loading geometry only.', error);
    objLoader.setMaterials(null);
    objLoader.setPath('');
    return objLoader.loadAsync(assetPath);
  }
}

async function loadModelAsset(modelEntry, assetPath) {
  const format = getModelFormat(modelEntry, assetPath);
  if (format === 'obj') {
    return loadObjAsset(assetPath);
  }

  const gltf = await loader.loadAsync(assetPath);
  return gltf.scene;
}

function mapSupabaseRowToModel(row) {
  return {
    id: row.id,
    name: row.name || 'Uploaded Model',
    source: 'upload',
    userId: row.user_id || null,
    uploadedByEmail: normalizeUsername(row.uploaded_by_email || ''),
    storagePath: row.storage_path,
    originalFileName: row.original_file_name || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

async function fetchLocalModels() {
  const response = await fetch('/api/models', {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`API responded with ${response.status}`);
  }

  const payload = await response.json();
  const remoteModels = Array.isArray(payload.models) ? payload.models : [];

  return remoteModels
    .filter((model) => model && typeof model.id === 'string' && typeof model.path === 'string')
    .map((model) => ({
      ...model,
      uploadedBy: normalizeUsername(model.uploadedBy || '')
    }));
}

async function fetchSupabaseModels() {
  if (!supabaseClient || !supabaseSession?.user) {
    return [];
  }

  const selectWithUploader = 'id,name,storage_path,original_file_name,created_at,updated_at,user_id,uploaded_by_email';
  const selectWithoutUploader = 'id,name,storage_path,original_file_name,created_at,updated_at,user_id';
  const selectColumns = supabaseSupportsUploaderEmail === false ? selectWithoutUploader : selectWithUploader;

  let { data, error } = await supabaseClient
    .from(supabaseModelsTable)
    .select(selectColumns)
    .order('created_at', { ascending: false });

  if (error && supabaseSupportsUploaderEmail !== false && isMissingSupabaseColumn(error, 'uploaded_by_email')) {
    supabaseSupportsUploaderEmail = false;
    ({ data, error } = await supabaseClient
      .from(supabaseModelsTable)
      .select(selectWithoutUploader)
      .order('created_at', { ascending: false }));
  }

  if (error) {
    throw error;
  }

  if (supabaseSupportsUploaderEmail === null && selectColumns === selectWithUploader) {
    supabaseSupportsUploaderEmail = true;
  }

  return Array.isArray(data) ? data.map(mapSupabaseRowToModel) : [];
}

function mergeModelLists(...modelLists) {
  const mergedModels = [];
  const seenIds = new Set();

  for (const model of [defaultModel, ...modelLists.flat()]) {
    if (!model?.id || seenIds.has(model.id)) {
      continue;
    }

    seenIds.add(model.id);
    mergedModels.push(model);
  }

  return mergedModels;
}

async function resolveModelAssetPath(model) {
  if (isDefaultModel(model)) {
    return model.path;
  }

  if (hasDirectModelPath(model)) {
    return model.path;
  }

  if (hasSupabaseStoragePath(model)) {
    if (!supabaseClient) {
      throw new Error('Supabase is not configured for this model.');
    }

    const { data, error } = await supabaseClient.storage
      .from(supabaseBucket)
      .createSignedUrl(model.storagePath, 60 * 30);

    if (error) {
      throw error;
    }

    if (!data?.signedUrl) {
      throw new Error('Supabase did not return a signed URL.');
    }

    return data.signedUrl;
  }

  throw new Error('Selected model does not include a loadable asset path.');
}

async function loadModel(modelEntry) {
  const loadId = ++loadSequence;

  try {
    const modelPath = await resolveModelAssetPath(modelEntry);
    const label = isDefaultModel(modelEntry) ? modelPath : getModelDisplayName(modelEntry);
    setStatus('checkpoint2', label);

    const model = await loadModelAsset(modelEntry, modelPath);
    if (loadId !== loadSequence) {
      return;
    }

    normalizeModel(model);
    removeActiveModel();

    turntableGroup.add(model);
    activeModelRoot = model;
    activeModelId = modelEntry.id;
    setStatus('checkpoint3Success', getModelDisplayName(modelEntry));
    void syncFittedVehicle(modelEntry);
  } catch (error) {
    console.error(error);
    setStatus('checkpoint3Fail', getModelDisplayName(modelEntry));
  }
}

async function refreshModelLibrary() {
  if (providerMode === 'supabase') {
    let cloudModels = [];
    let localModels = [];
    let cloudAvailable = false;
    let localAvailable = false;

    if (supabaseSession?.user) {
      try {
        cloudModels = await fetchSupabaseModels();
        cloudAvailable = true;
        if (feedbackKey === 'authRequired' || feedbackKey === 'cloudLibraryLoadFail') {
          clearFeedback();
        }
      } catch (error) {
        console.error(error);
        setFeedback('cloudLibraryLoadFail', error.message || 'Unknown error');
      }
    }

    if (!modelPipelineBaseUrl) {
      try {
        localModels = await fetchLocalModels();
        localAvailable = true;
        if (feedbackKey === 'authRequired' && localModels.length) {
          clearFeedback();
        }
      } catch (error) {
        console.warn('Local model API is unavailable.', error);
      }
    }

    availableModels = mergeModelLists(cloudModels, localModels);
    uploadApiAvailable = cloudAvailable;
    setUploadControlsEnabled(cloudAvailable);

    if (!supabaseSession?.user && !localAvailable) {
      selectedModelId = defaultModelId;
      setFeedback('authRequired');
    }
  } else {
    try {
      const localModels = await fetchLocalModels();
      availableModels = mergeModelLists(localModels);
      uploadApiAvailable = true;
      setUploadControlsEnabled(true);
      if (feedbackKey === 'uploadUnavailable') {
        clearFeedback();
      }
    } catch (error) {
      console.warn('Local model API is unavailable.', error);
      availableModels = [defaultModel];
      selectedModelId = defaultModelId;
      uploadApiAvailable = false;
      setUploadControlsEnabled(false);
      renderModelOptions();
      syncModelActions();
      updateUrlState();
      setFeedback('uploadUnavailable');
      return;
    }
  }

  if (!availableModels.some((model) => model.id === selectedModelId)) {
    selectedModelId = defaultModelId;
  }

  renderModelOptions();
  syncModelActions();
  updateUrlState();
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read file.'));
        return;
      }

      const commaIndex = result.indexOf(',');
      if (commaIndex < 0) {
        reject(new Error('Failed to encode file.'));
        return;
      }

      resolve(result.slice(commaIndex + 1));
    };

    reader.onerror = () => {
      reject(reader.error || new Error('Failed to read file.'));
    };

    reader.readAsDataURL(file);
  });
}

async function uploadModelToLocalApi(file, fallbackName) {
  const dataBase64 = await fileToBase64(file);
  const uploadedBy = getSessionUsername(supabaseSession);
  const response = await fetch('/api/models', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      fileName: file.name,
      name: fallbackName,
      dataBase64,
      uploadedBy
    })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(extractApiError(payload, response.status));
  }

  return payload.model;
}

async function uploadModelToSupabase(file, fallbackName, generatedId) {
  if (!supabaseClient || !supabaseSession?.user) {
    throw new Error('Not signed in.');
  }

  const normalizedName = normalizeModelName(fallbackName || file.name.replace(/\.glb$/i, '') || 'Uploaded Model');
  const userId = supabaseSession.user.id;
  if (generatedId) {
    const { data, error } = await supabaseClient.from(supabaseModelsTable).select('*').eq('id', generatedId).maybeSingle();
    if (error) throw error;
    if (data) return mapSupabaseRowToModel(data);
  }
  const storagePath = generatedId
    ? `${userId}/generated/${generatedId}.glb`
    : `${userId}/${Date.now()}-${toFileSlug(file.name)}-${randomSuffix()}.glb`;

  const { error: uploadError } = await supabaseClient.storage.from(supabaseBucket).upload(storagePath, file, {
    cacheControl: '3600',
    contentType: 'model/gltf-binary',
    upsert: Boolean(generatedId)
  });

  if (uploadError) {
    throw uploadError;
  }

  const insertPayload = {
    name: normalizedName,
    storage_path: storagePath,
    original_file_name: file.name
  };
  if (generatedId) Object.assign(insertPayload, { id: generatedId, user_id: userId });

  const uploaderEmail = getSessionUsername(supabaseSession);
  if (supabaseSupportsUploaderEmail !== false && uploaderEmail) {
    insertPayload.uploaded_by_email = uploaderEmail;
  }

  let { data, error: insertError } = await supabaseClient
    .from(supabaseModelsTable)
    .insert(insertPayload)
    .select('*')
    .limit(1)
    .single();

  if (
    insertError &&
    Object.prototype.hasOwnProperty.call(insertPayload, 'uploaded_by_email') &&
    isMissingSupabaseColumn(insertError, 'uploaded_by_email')
  ) {
    supabaseSupportsUploaderEmail = false;
    delete insertPayload.uploaded_by_email;
    ({ data, error: insertError } = await supabaseClient
      .from(supabaseModelsTable)
      .insert(insertPayload)
      .select('*')
      .limit(1)
      .single());
  }

  if (insertError) {
    if (generatedId && insertError.code === '23505') {
      const { data: existing, error } = await supabaseClient.from(supabaseModelsTable).select('*').eq('id', generatedId).single();
      if (error) throw error;
      return mapSupabaseRowToModel(existing);
    }
    if (!generatedId) await supabaseClient.storage.from(supabaseBucket).remove([storagePath]);
    throw insertError;
  }

  if (supabaseSupportsUploaderEmail === null) {
    supabaseSupportsUploaderEmail = true;
  }

  return mapSupabaseRowToModel(data);
}

async function selectAndLoadCreatedModel(createdModel) {
  await refreshModelLibrary();

  if (!createdModel?.id) {
    return;
  }

  if (!availableModels.some((model) => model.id === createdModel.id)) {
    availableModels = [
      defaultModel,
      createdModel,
      ...availableModels.filter((model) => model.id !== defaultModelId && model.id !== createdModel.id)
    ];
  }

  selectedModelId = createdModel.id;
  renderModelOptions();
  syncModelActions();
  updateUrlState();

  const selectedModel = getModelById(selectedModelId);
  if (selectedModel) {
    await loadModel(selectedModel);
  }
}

async function renameModelInLocalApi(modelId, nextName) {
  const response = await fetch(`/api/models/${encodeURIComponent(modelId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ name: nextName })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(extractApiError(payload, response.status));
  }

  return payload.model;
}

async function renameModelInSupabase(modelId, nextName) {
  if (!supabaseClient || !supabaseSession?.user) {
    throw new Error('Not signed in.');
  }

  const { data, error } = await supabaseClient
    .from(supabaseModelsTable)
    .update({ name: nextName })
    .eq('id', modelId)
    .select('*')
    .limit(1)
    .single();

  if (error) {
    throw error;
  }

  return mapSupabaseRowToModel(data);
}

async function deleteModelInLocalApi(modelId) {
  const response = await fetch(`/api/models/${encodeURIComponent(modelId)}`, {
    method: 'DELETE'
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(extractApiError(payload, response.status));
  }
}

async function deleteModelInSupabase(model) {
  if (!supabaseClient || !supabaseSession?.user) {
    throw new Error('Not signed in.');
  }

  const { error: rowError } = await supabaseClient.from(supabaseModelsTable).delete().eq('id', model.id);
  if (rowError) {
    throw rowError;
  }

  if (model.storagePath) {
    const wheelPath = `${supabaseSession.user.id}/wheels/${model.id}`;
    const { error: removeError } = await supabaseClient.storage.from(supabaseBucket).remove([
      model.storagePath, ...['vehicle.zip', 'project.json', 'design.zip', 'fitted.glb'].map((file) => `${wheelPath}/${file}`)
    ]);
    if (removeError) {
      console.warn('Storage cleanup warning:', removeError.message);
    }
  }
}

async function uploadModel(file) {
  const isCloudSessionMissing = providerMode === 'supabase' && !supabaseSession?.user;
  if (isCloudSessionMissing) {
    setFeedback('authRequired');
    return;
  }

  if (!isGlbFile(file)) {
    setFeedback('invalidFileType');
    return;
  }

  const maxMb = maxUploadBytes / (1024 * 1024);
  if (file.size > maxUploadBytes) {
    setFeedback('uploadTooLarge', maxMb);
    return;
  }

  setFeedback('uploadInProgress');

  try {
    const fallbackName = file.name.replace(/\.glb$/i, '') || 'Uploaded Model';
    const createdModel =
      providerMode === 'supabase'
        ? await uploadModelToSupabase(file, fallbackName)
        : await uploadModelToLocalApi(file, fallbackName);

    await selectAndLoadCreatedModel(createdModel);

    setFeedback('uploadSuccess', createdModel?.name || fallbackName);
  } catch (error) {
    console.error(error);
    setFeedback('uploadFail', error.message || 'Unknown error');
  } finally {
    if (modelFileInput) {
      modelFileInput.value = '';
    }
  }
}

function getSupportedVideoMimeType() {
  if (!window.MediaRecorder) {
    return '';
  }

  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  return candidates.find((mimeType) => MediaRecorder.isTypeSupported(mimeType)) || '';
}

function getScanInstructionForProgress(progress) {
  if (progress < 20) return 'scanInstructionFront';
  if (progress < 45) return 'scanInstructionRight';
  if (progress < 70) return 'scanInstructionBack';
  if (progress < 92) return 'scanInstructionLeft';
  return 'scanInstructionFinish';
}

function clearScanTimers() {
  if (scanFrameTimerId) {
    window.clearInterval(scanFrameTimerId);
    scanFrameTimerId = null;
  }

  if (scanProgressTimerId) {
    window.clearInterval(scanProgressTimerId);
    scanProgressTimerId = null;
  }

  if (scanAutoStopTimerId) {
    window.clearTimeout(scanAutoStopTimerId);
    scanAutoStopTimerId = null;
  }
}

async function openScanPanel() {
  if (!scanPanel) return;

  scanPanel.hidden = false;
  scanIsOpen = true;
  controls.enabled = false;
  resetScanCaptureState();
  setScanInstruction('scanInstructionIdle');
  setScanStatus('scanStatusIdle');
  updateScanControls();

  await startScanCamera();
}

function closeScanPanel() {
  if (scanIsSubmitting) return;

  if (scanIsRecording) {
    stopScanRecording();
  }

  stopScanCamera();
  resetScanCaptureState();

  if (scanPanel) {
    scanPanel.hidden = true;
  }

  scanIsOpen = false;
  controls.enabled = true;
}

async function startScanCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setScanStatus('scanCameraUnavailable');
    updateScanControls();
    return;
  }

  if (scanStream) {
    updateScanControls();
    return;
  }

  setScanStatus('scanCameraRequest');
  updateScanControls();

  try {
    scanStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      }
    });

    if (scanVideo) {
      scanVideo.srcObject = scanStream;
      await scanVideo.play();
    }

    setScanInstruction('scanInstructionReady');
    setScanStatus('scanCameraReady');
  } catch (error) {
    console.error(error);
    scanStream = null;
    setScanInstruction('scanInstructionIdle');
    setScanStatus('scanCameraFail', error.message || 'Unknown error');
  } finally {
    updateScanControls();
  }
}

function stopScanCamera() {
  if (scanStream) {
    for (const track of scanStream.getTracks()) {
      track.stop();
    }
  }

  scanStream = null;

  if (scanVideo) {
    scanVideo.pause();
    scanVideo.srcObject = null;
  }

  updateScanControls();
}

async function startScanRecording() {
  if (!scanStream) {
    await startScanCamera();
  }

  if (!scanStream || scanIsRecording || scanIsSubmitting) {
    return;
  }

  resetScanCaptureState();
  scanIsRecording = true;
  scanStartedAt = performance.now();
  setScanStatus('scanRecording');
  setScanInstruction('scanInstructionFront');

  captureScanFrame();
  scanFrameTimerId = window.setInterval(captureScanFrame, scanFrameIntervalMs);
  scanProgressTimerId = window.setInterval(updateScanRecordingProgress, 200);
  scanAutoStopTimerId = window.setTimeout(stopScanRecording, scanCaptureDurationMs);
  updateScanRecordingProgress();
  updateScanControls();
}

function stopScanRecording() {
  if (!scanIsRecording) return;

  scanIsRecording = false;
  scanElapsedMs = Math.min(performance.now() - scanStartedAt, scanCaptureDurationMs);
  clearScanTimers();

  if (scanMediaRecorder && scanMediaRecorder.state !== 'inactive') {
    scanMediaRecorder.stop();
  }

  if (scanProgress) {
    scanProgress.value = Math.min(100, (scanElapsedMs / scanCaptureDurationMs) * 100);
  }

  setScanInstruction('scanInstructionFinish');

  if (scanFrames.length < scanMinimum()) {
    setScanStatus('scanTooFewFrames', scanMinimum());
  } else {
    setScanStatus('scanRecordingStopped', scanFrames.length);
  }

  updateScanStats();
  updateScanControls();
}

function updateScanRecordingProgress() {
  if (!scanIsRecording) {
    updateScanStats();
    return;
  }

  scanElapsedMs = Math.min(performance.now() - scanStartedAt, scanCaptureDurationMs);
  const progress = Math.min(100, (scanElapsedMs / scanCaptureDurationMs) * 100);

  if (scanProgress) {
    scanProgress.value = progress;
  }

  const nextInstructionKey = getScanInstructionForProgress(progress);
  if (nextInstructionKey !== scanInstructionKey) {
    setScanInstruction(nextInstructionKey);
  }

  updateScanStats();

  if (progress >= 100) {
    stopScanRecording();
  }
}

function captureScanFrame() {
  if (
    !scanVideo ||
    scanVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
    !scanVideo.videoWidth ||
    !scanVideo.videoHeight ||
    scanFrames.length >= maxScanFrames
  ) {
    scanDroppedFrameCount += 1;
    updateScanStats();
    return;
  }

  const sourceWidth = scanVideo.videoWidth;
  const sourceHeight = scanVideo.videoHeight;
  const scale = Math.min(scanMaxImageDimension / Math.max(sourceWidth, sourceHeight), 1);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const frameCanvas = document.createElement('canvas');
  frameCanvas.width = width;
  frameCanvas.height = height;

  const context = frameCanvas.getContext('2d');
  if (!context) return;

  try {
    context.drawImage(scanVideo, 0, 0, width, height);
  } catch (error) {
    console.warn('Scan frame capture failed.', error);
    scanDroppedFrameCount += 1;
    updateScanStats();
    return;
  }

  let dataUrl = '';
  try {
    dataUrl = frameCanvas.toDataURL('image/jpeg', scanImageQuality);
  } catch (error) {
    console.warn('Scan frame export failed.', error);
    scanDroppedFrameCount += 1;
    updateScanStats();
    return;
  }

  const commaIndex = dataUrl.indexOf(',');
  const dataBase64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1).trim() : '';
  if (!dataBase64) {
    scanDroppedFrameCount += 1;
    updateScanStats();
    return;
  }

  scanFrames.push({
    index: scanFrames.length,
    mimeType: 'image/jpeg',
    dataBase64,
    capturedAtMs: Math.round(Math.max(0, performance.now() - scanStartedAt)),
    width,
    height
  });

  updateScanStats();

  if (scanFrames.length >= maxScanFrames && scanIsRecording) {
    stopScanRecording();
  }
}

function buildScanPayload(modelName) {
  const frames = scanFrames
    .filter((frame) => frame && typeof frame.dataBase64 === 'string' && frame.dataBase64.trim())
    .map((frame, index) => ({
      ...frame,
      index,
      dataBase64: frame.dataBase64.trim()
    }));

  return {
    name: modelName,
    source: 'camera-photogrammetry',
    capture: {
      mode: 'photogrammetry-keyframes',
      targetDetail: 'low',
      durationMs: Math.round(scanElapsedMs),
      frameCount: frames.length,
      videoMimeType: scanVideoBlob?.type || null,
      videoSizeBytes: scanVideoBlob?.size || 0
    },
    frames
  };
}

function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function getPhotogrammetryRequestUrl() {
  return new URL('/api/photogrammetry', modelPipelineBaseUrl || location.origin).href;
}

function resolvePhotogrammetryStatusUrl(statusUrl, requestUrl) {
  if (!statusUrl) {
    return '';
  }

  const baseUrl = new URL(requestUrl, window.location.href);
  return new URL(statusUrl, baseUrl).toString();
}

async function readJsonResponse(response) {
  return response.json().catch(() => ({}));
}

async function pollPhotogrammetryJob(statusUrl) {
  const startedAt = performance.now();
  const maxAttempts = 120;
  photogrammetryResultBaseUrl = statusUrl;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await delay(5000);

    const elapsedSeconds = Math.round((performance.now() - startedAt) / 1000);
    setScanStatus('scanPhotogrammetryWaiting', elapsedSeconds);

    const response = await fetch(statusUrl, {
      headers: {
        Accept: 'application/json'
      }
    });
    const payload = await readJsonResponse(response);

    if (!response.ok) {
      throw new Error(extractApiError(payload, response.status));
    }

    const state = String(payload.status || payload.state || '').toLowerCase();
    if (state === 'failed' || state === 'error' || state === 'cancelled') {
      throw new Error(payload.error || payload.message || 'Photogrammetry failed.');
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

  throw new Error('Photogrammetry timed out.');
}

async function submitPhotogrammetryScan(modelName) {
  const requestUrl = getPhotogrammetryRequestUrl();
  photogrammetryResultBaseUrl = requestUrl;
  const response = await fetch(requestUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(buildScanPayload(modelName))
  });
  const payload = await readJsonResponse(response);

  if (!response.ok) {
    throw new Error(extractApiError(payload, response.status));
  }

  const statusUrl = resolvePhotogrammetryStatusUrl(payload.statusUrl || payload.pollUrl, requestUrl);
  const state = String(payload.status || payload.state || '').toLowerCase();
  if (statusUrl && (response.status === 202 || state === 'queued' || state === 'processing')) {
    return pollPhotogrammetryJob(statusUrl);
  }

  return payload.result || payload;
}

function resolveServiceAssetUrl(assetPath) {
  if (!assetPath) {
    return assetPath;
  }

  try {
    const baseUrl = new URL(photogrammetryResultBaseUrl, window.location.href);
    return new URL(assetPath, baseUrl).toString();
  } catch {
    return assetPath;
  }
}

function isExternalAssetUrl(assetPath) {
  if (!assetPath) {
    return false;
  }

  try {
    return new URL(assetPath, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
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

function base64ToFile(dataBase64, fileName) {
  const binary = atob(stripDataUriPrefix(dataBase64));
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new File([bytes], fileName, { type: 'model/gltf-binary' });
}

async function fetchGlbFileFromUrl(modelUrl, fileName) {
  const response = await fetch(modelUrl);
  if (!response.ok) {
    throw new Error(`Model download failed with ${response.status}`);
  }

  const blob = await response.blob();
  return new File([blob], fileName, { type: 'model/gltf-binary' });
}

async function assertGlbSignature(file) {
  const header = await file.slice(0, 4).arrayBuffer();
  if (header.byteLength < 4 || new DataView(header).getUint32(0, true) !== 0x46546c67) {
    throw new Error('Photogrammetry service did not return a valid GLB file.');
  }
}

async function persistPhotogrammetryResult(result, fallbackName) {
  const payload = result?.result && typeof result.result === 'object' ? result.result : result;
  const modelPayload = payload?.model && typeof payload.model === 'object' ? payload.model : payload;

  if (modelPayload?.id && (modelPayload.path || modelPayload.storagePath)) {
    const shouldResolvePath = modelPayload.path && !modelPayload.storagePath;
    const resolvedPath = shouldResolvePath ? resolveServiceAssetUrl(modelPayload.path) : modelPayload.path;
    const isExternalPath = shouldResolvePath && isExternalAssetUrl(resolvedPath);
    return {
      ...modelPayload,
      source: isExternalPath ? 'external-photogrammetry' : modelPayload.source || 'photogrammetry',
      path: resolvedPath,
      assetRoot: shouldResolvePath ? resolveServiceAssetUrl(modelPayload.assetRoot) : modelPayload.assetRoot
    };
  }

  const dataBase64 =
    modelPayload?.dataBase64 ||
    modelPayload?.modelDataBase64 ||
    modelPayload?.glbBase64 ||
    payload?.dataBase64 ||
    payload?.glbBase64;
  const modelUrl =
    modelPayload?.modelUrl ||
    modelPayload?.url ||
    modelPayload?.glbUrl ||
    payload?.modelUrl ||
    payload?.glbUrl;
  const modelName = normalizeModelName(modelPayload?.name || payload?.name || fallbackName);
  const fileName = ensureGlbFileName(modelPayload?.fileName || payload?.fileName, modelName);

  let file = null;
  if (dataBase64) {
    file = base64ToFile(dataBase64, fileName);
  } else if (modelUrl) {
    file = await fetchGlbFileFromUrl(modelUrl, fileName);
  }

  if (!file) {
    throw new Error('Photogrammetry service did not return a GLB file.');
  }

  if (file.size > maxUploadBytes) {
    const maxMb = maxUploadBytes / (1024 * 1024);
    throw new Error(`Model exceeds the ${maxMb}MB limit.`);
  }

  await assertGlbSignature(file);

  return providerMode === 'supabase'
    ? uploadModelToSupabase(file, modelName)
    : uploadModelToLocalApi(file, modelName);
}

async function createModelFromScan() {
  if (!pipelineCameraAvailable) return;
  if (scanFrames.length < scanMinimum()) {
    setScanStatus('scanTooFewFrames', scanMinimum());
    return;
  }

  const datePart = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const modelName = normalizeModelName(`Photogrammetry Scan ${datePart}`);

  if (modelPipelines?.cameraUsesPhotoWorker) {
    const frameCount = Math.min(scanFrames.length, 32);
    const frames = Array.from({ length: frameCount }, (_, i) => {
      const frame = scanFrames[Math.round(i * (scanFrames.length - 1) / (frameCount - 1))];
      const bytes = Uint8Array.from(atob(frame.dataBase64), (character) => character.charCodeAt(0));
      return new File([bytes], `photo-${i + 1}.jpg`, { type: 'image/jpeg' });
    });
    closeScanPanel();
    modelPipelines.submitCameraFrames(frames, modelName);
    return;
  }

  scanIsSubmitting = true;
  setScanStatus('scanPhotogrammetryInProgress');
  updateScanControls();
  stopScanCamera();

  try {
    const result = await submitPhotogrammetryScan(modelName);
    const createdModel = await persistPhotogrammetryResult(result, modelName);
    await selectAndLoadCreatedModel(createdModel);

    const displayName = createdModel?.name || modelName;
    setFeedback('uploadSuccess', displayName);
    setScanStatus('scanPhotogrammetrySuccess', displayName);
    resetScanCaptureState();

    if (scanPanel) {
      scanPanel.hidden = true;
    }

    scanIsOpen = false;
    controls.enabled = true;
  } catch (error) {
    console.error(error);
    setScanStatus('scanPhotogrammetryFail', error.message || 'Unknown error');
  } finally {
    scanIsSubmitting = false;
    updateScanControls();
  }
}

async function renameSelectedModel() {
  const selectedModel = getModelById(selectedModelId);
  if (!selectedModel || isDefaultModel(selectedModel)) {
    setFeedback('renameDefaultBlocked');
    return;
  }

  const nextName = normalizeModelName(modelNameInput ? modelNameInput.value : '');
  if (!nextName) {
    setFeedback('renameEmptyName');
    return;
  }

  setFeedback('renameInProgress');

  try {
    const renamedModel =
      shouldUseSupabaseModelApi(selectedModel)
        ? await renameModelInSupabase(selectedModel.id, nextName)
        : await renameModelInLocalApi(selectedModel.id, nextName);

    await refreshModelLibrary();

    selectedModelId = renamedModel?.id || selectedModel.id;
    renderModelOptions();
    syncModelActions();
    updateUrlState();

    const refreshedModel = getModelById(selectedModelId);
    if (refreshedModel && activeModelId === refreshedModel.id) {
      setStatus('checkpoint3Success', getModelDisplayName(refreshedModel));
    }

    setFeedback('renameSuccess', renamedModel?.name || nextName);
  } catch (error) {
    console.error(error);
    setFeedback('renameFail', error.message || 'Unknown error');
  }
}

async function deleteSelectedModel() {
  const selectedModel = getModelById(selectedModelId);
  if (!selectedModel || isDefaultModel(selectedModel)) {
    setFeedback('deleteDefaultBlocked');
    return;
  }

  const displayName = getModelDisplayName(selectedModel);
  const confirmed = window.confirm(i18n[currentLang].deleteConfirm(displayName));
  if (!confirmed) {
    return;
  }

  setFeedback('deleteInProgress');

  const deletedId = selectedModel.id;
  const deletedWasActive = activeModelId === deletedId;

  try {
    if (shouldUseSupabaseModelApi(selectedModel)) {
      await deleteModelInSupabase(selectedModel);
    } else {
      await deleteModelInLocalApi(selectedModel.id);
    }

    await refreshModelLibrary();

    if (selectedModelId === deletedId || !availableModels.some((model) => model.id === selectedModelId)) {
      selectedModelId = defaultModelId;
    }

    renderModelOptions();
    syncModelActions();
    updateUrlState();

    if (deletedWasActive) {
      const fallbackModel = getModelById(selectedModelId) || defaultModel;
      await loadModel(fallbackModel);
    }

    setFeedback('deleteSuccess', displayName);
  } catch (error) {
    console.error(error);
    setFeedback('deleteFail', error.message || 'Unknown error');
  }
}

function getAuthCredentials() {
  const username = normalizeUsername(authUsernameInput?.value || '');
  const password = authPasswordInput?.value || '';
  const email = username;

  return { username, password, email };
}

function validateAuthCredentials({ username, password }) {
  if (!username) {
    setFeedback('authUsernameMissing');
    return false;
  }

  if (!isValidUsername(username)) {
    setFeedback('authUsernameInvalid');
    return false;
  }

  if (!password) {
    setFeedback('authPasswordMissing');
    return false;
  }

  if (password.length < minPasswordLength) {
    setFeedback('authPasswordTooShort', minPasswordLength);
    return false;
  }

  return true;
}

async function signInWithSupabasePassword() {
  if (!supabaseClient) return;

  const credentials = getAuthCredentials();
  if (!validateAuthCredentials(credentials)) {
    return;
  }

  setFeedback('authSignInInProgress');

  try {
    const { error } = await supabaseClient.auth.signInWithPassword({
      email: credentials.email,
      password: credentials.password
    });

    if (error) {
      throw error;
    }

    setFeedback('authSignInSuccess');
  } catch (error) {
    console.error(error);
    setFeedback('authSignInFail', error.message || 'Unknown error');
  }
}

async function signUpWithSupabasePassword() {
  if (!supabaseClient) return;

  const credentials = getAuthCredentials();
  if (!validateAuthCredentials(credentials)) {
    return;
  }

  setFeedback('authSignUpInProgress');

  try {
    const redirectTo = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    const localPart = credentials.email.split('@')[0] || credentials.email;
    const { data, error } = await supabaseClient.auth.signUp({
      email: credentials.email,
      password: credentials.password,
      options: {
        emailRedirectTo: redirectTo,
        data: {
          username: localPart
        }
      }
    });

    if (error) {
      throw error;
    }

    if (!data.session) {
      setFeedback('authSignUpNeedsVerification');
      return;
    }

    setFeedback('authSignUpSuccess');
  } catch (error) {
    console.error(error);
    setFeedback('authSignUpFail', error.message || 'Unknown error');
  }
}

async function signOutFromSupabase() {
  if (!supabaseClient) return;

  try {
    const { error } = await supabaseClient.auth.signOut({ scope: 'local' });
    if (error) {
      throw error;
    }

    setFeedback('authSignOutSuccess');
  } catch (error) {
    console.error(error);
    setFeedback('authSignOutFail', error.message || 'Unknown error');
  }
}

async function handleSupabaseSession(session) {
  supabaseSession = session;
  updateAuthUi();

  await refreshModelLibrary();

  if (!availableModels.some((model) => model.id === selectedModelId)) {
    selectedModelId = defaultModelId;
  }

  renderModelOptions();
  syncModelActions();
  updateUrlState();

  const selectedModel = getModelById(selectedModelId) || defaultModel;
  await loadModel(selectedModel);
}

applyLanguage();
setStatus('loading');

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(2.5, 1.2, 4);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setClearAlpha(0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

function resizeShowroom() {
  const { innerWidth: width, innerHeight: height } = window;
  const compact = width <= 640;
  const horizontalOffset = compact ? 0 : Math.round(Math.min(width * 0.075, 100));
  const verticalOffset = compact ? Math.round(height * 0.22) : 0;
  camera.fov = compact ? 52 : 46;
  camera.setViewOffset(width, height, horizontalOffset, verticalOffset, width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
}

resizeShowroom();

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.8, 0);
controls.maxDistance = 9;
controls.minDistance = 2.2;
controls.maxPolarAngle = Math.PI * 0.48;

const studioLighting = new RoomEnvironment();
const reflectionGenerator = new THREE.PMREMGenerator(renderer);
scene.environment = reflectionGenerator.fromScene(studioLighting, 0.04).texture;
scene.environmentIntensity = 0.55;
reflectionGenerator.dispose();
studioLighting.dispose();

const hemiLight = new THREE.HemisphereLight(0xe8f0ff, 0x9299a5, 1.05);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff3e8, 2.05);
keyLight.position.set(4.5, 5.5, 4);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 20;
keyLight.shadow.camera.left = -3.2;
keyLight.shadow.camera.right = 3.2;
keyLight.shadow.camera.top = 3.2;
keyLight.shadow.camera.bottom = -3.2;
keyLight.shadow.normalBias = 0.013;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xf0f5ff, 1.05);
fillLight.position.set(-4, 2.6, 3.6);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xe2edff, 1.15);
rimLight.position.set(-2, 4.5, -5.8);
scene.add(rimLight);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.ShadowMaterial({ opacity: 0.32 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const platform = new THREE.Mesh(
  new THREE.CylinderGeometry(1.53, 1.65, 0.22, 80),
  new THREE.MeshStandardMaterial({
    color: '#344153',
    roughness: 0.54,
    metalness: 0.36
  })
);
platform.position.y = 0.11;
platform.castShadow = true;
platform.receiveShadow = true;
scene.add(platform);

const platformTop = new THREE.Mesh(
  new THREE.CylinderGeometry(1.51, 1.54, 0.03, 80),
  new THREE.MeshStandardMaterial({
    color: '#627186',
    roughness: 0.62,
    metalness: 0.23
  })
);
platformTop.position.y = 0.235;
platformTop.receiveShadow = true;
scene.add(platformTop);

const turntableGroup = new THREE.Group();
turntableGroup.position.y = 0.25;
scene.add(turntableGroup);

rotationToggle.addEventListener('click', () => {
  rotationEnabled = !rotationEnabled;
  updateRotationButton();
  try {
    localStorage.setItem(rotationPreferenceKey, rotationEnabled ? 'on' : 'off');
  } catch {
    // The control still works for the current visit.
  }
});
const loader = new GLTFLoader();
const objLoader = new OBJLoader();
const mtlLoader = new MTLLoader();

if (langToggle) {
  langToggle.addEventListener('click', () => {
    currentLang = currentLang === 'en' ? 'lt' : 'en';
    applyLanguage();
    updateUrlState();
  });
}

if (modelSelect) {
  modelSelect.addEventListener('change', async (event) => {
    selectedModelId = event.target.value;
    updateUrlState();
    syncModelActions();

    const model = getModelById(selectedModelId);
    if (model) {
      await loadModel(model);
    }
  });
}

if (uploadForm) {
  uploadForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!uploadApiAvailable) {
      setFeedback(providerMode === 'supabase' ? 'authRequired' : 'uploadUnavailable');
      return;
    }

    const file = modelFileInput?.files?.[0];
    if (!file) {
      setFeedback('noFileSelected');
      return;
    }

    await uploadModel(file);
  });
}

if (scanOpenButton) {
  scanOpenButton.addEventListener('click', () => {
    openScanPanel().catch((error) => {
      console.error(error);
      setScanStatus('scanCameraFail', error.message || 'Unknown error');
    });
  });
}

if (scanStartCameraButton) {
  scanStartCameraButton.addEventListener('click', () => {
    startScanCamera().catch((error) => {
      console.error(error);
      setScanStatus('scanCameraFail', error.message || 'Unknown error');
    });
  });
}

if (scanRecordButton) {
  scanRecordButton.addEventListener('click', () => {
    startScanRecording().catch((error) => {
      console.error(error);
      setScanStatus('scanCameraFail', error.message || 'Unknown error');
    });
  });
}

if (scanStopButton) {
  scanStopButton.addEventListener('click', stopScanRecording);
}

if (scanSubmitButton) {
  scanSubmitButton.addEventListener('click', () => {
    createModelFromScan().catch((error) => {
      console.error(error);
      setScanStatus('scanPhotogrammetryFail', error.message || 'Unknown error');
    });
  });
}

if (scanCloseButton) {
  scanCloseButton.addEventListener('click', closeScanPanel);
}

if (renameForm) {
  renameForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await renameSelectedModel();
  });
}

if (deleteButton) {
  deleteButton.addEventListener('click', async () => {
    await deleteSelectedModel();
  });
}

if (authForm) {
  authForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await signInWithSupabasePassword();
  });
}

if (authSignUpButton) {
  authSignUpButton.addEventListener('click', async () => {
    await signUpWithSupabasePassword();
  });
}

if (authSignOutButton) {
  authSignOutButton.addEventListener('click', async () => {
    await signOutFromSupabase();
  });
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && scanIsOpen && !scanIsSubmitting) {
    closeScanPanel();
  }
});

window.addEventListener('resize', resizeShowroom);

async function initializeSupabaseAuth() {
  if (!supabaseClient) {
    return;
  }

  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    console.warn('Could not read Supabase auth session:', error.message);
  }

  supabaseSession = data?.session || null;
  updateAuthUi();

  supabaseClient.auth.onAuthStateChange((event, session) => {
    setTimeout(() => {
      handleSupabaseSession(session).catch((authError) => {
        console.error(authError);
      });
    }, 0);
  });
}

async function initializeModels() {
  if (supabaseConfigured) {
    await initializeSupabaseAuth();
  }

  await refreshModelLibrary();

  if (!availableModels.some((model) => model.id === selectedModelId)) {
    selectedModelId = defaultModelId;
  }

  renderModelOptions();
  syncModelActions();
  updateUrlState();

  const selectedModel = getModelById(selectedModelId) || defaultModel;
  await loadModel(selectedModel);
}

async function wheelArtifact(model, file, request, data, checkOnly = false) {
  if (providerMode === 'local') {
    try {
      const options = checkOnly ? { method: 'HEAD' } : data ? { method: 'PUT', body: data } : {};
      const response = await request(`wheels/${model.id}/${file}`, options);
      if (checkOnly) return true;
      return data ? null : response.blob();
    } catch (error) {
      if (!data && error.status === 404) return null;
      throw error;
    }
  }
  const userId = supabaseSession?.user.id;
  if (!userId || model.userId !== userId) throw new Error('Sign in to access this model.');
  const bucket = supabaseClient.storage.from(supabaseBucket);
  const folder = `${userId}/wheels/${model.id}`;
  const path = `${folder}/${file}`;
  if (data) {
    const { error } = await bucket.upload(path, data, { upsert: true, contentType: data.type });
    if (error) throw error;
    return null;
  }
  const { data: objects, error: listError } = await bucket.list(folder, { search: file });
  if (listError) throw listError;
  const exists = objects?.some((object) => object.name === file);
  if (checkOnly) return Boolean(exists);
  if (!exists) return null;
  const { data: artifact, error } = await bucket.download(path);
  if (error) throw error;
  return artifact;
}

async function publishPipelineJob(job, request, owner) {
  let model;
  if (providerMode === 'local') {
    ({ model } = await request(`jobs/${job.id}/publish`, { method: 'POST' }).then((response) => response.json()));
  } else {
    if (job.hasWheelPackage) {
      const vehicle = await request(`jobs/${job.id}/wheel-package.zip`).then((response) => response.blob());
      await wheelArtifact({ id: job.id, userId: owner }, 'vehicle.zip', request, vehicle);
    }
    const blob = await request(`jobs/${job.id}/model.glb`).then((response) => response.blob());
    if (supabaseSession?.user.id !== owner) throw new Error('Sign in to save this model.');
    model = await uploadModelToSupabase(new File([blob], `${job.kind}-model.glb`, { type: blob.type }), job.name, job.id);
  }
  if (providerMode === 'local' || supabaseSession?.user.id === owner) await selectAndLoadCreatedModel(model);
  return model;
}

let previousFrameTime;
function animate(time = performance.now()) {
  if (rotationEnabled && previousFrameTime !== undefined) {
    const seconds = Math.max(0, Math.min((time - previousFrameTime) / 1000, 0.05));
    turntableGroup.rotation.y += seconds * 0.21;
  }
  previousFrameTime = time;
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

modelPipelines = initializeModelPipelines({
  baseUrl: modelPipelineBaseUrl,
  getLanguage: () => currentLang,
  getContext: () => ({
    owner: providerMode === 'local' ? 'local' : supabaseSession?.user.id ?? null,
    token: supabaseSession?.access_token,
    model: getModelById(selectedModelId)
  }),
  getModelFile: async () => {
    const model = getModelById(selectedModelId);
    const asset = await resolveModelAssetPath(model);
    if (getModelFormat(model, asset) !== 'glb') throw new Error('Choose a GLB model first.');
    return fetchGlbFileFromUrl(asset, 'model.glb');
  },
  publish: publishPipelineJob,
  wheelAsset: wheelArtifact,
  onFittedApplied: (model) => syncFittedVehicle(model, true),
  onCameraAvailability: (available) => {
    pipelineCameraAvailable = available;
    updateScanControls();
    updateScanStats();
  }
});
await initializeModels();
animate();
setStatus('checkpoint4');
