# Car Showroom

A game-inspired 3D car showroom built with `Three.js` and `Vite`, now with authenticated cloud model storage via Supabase.

## 3D service integration

[Set up the GPU PC and connect the five repositories](docs/3d-integration.md). The showroom accepts video, overlapping photos, blueprint archives, and existing GLBs for processing. It saves generated models in the active model library and opens compatible blueprint outputs in Wheel Studio. Generation controls depend on the Node gateway and worker readiness. Direct GLB uploads and viewing saved cloud models remain available with Supabase.

## Highlights

- Pause or resume the turntable from the top-left controls. Camera orbit and zoom work in either state.
- Upload `.glb` files from the web UI.
- Capture a guided phone camera scan and turn keyframes into a low-detail photogrammetry model.
- Persist model metadata + files in Supabase (`Auth` + `Postgres` + `Storage`).
- Toggle, rename, and delete uploaded models from the same in-page panel.
- Show origin for the selected model (default database model or uploader identity).
- Keep the default model at `/models/cars/car.glb`.

## Modes

This app supports two runtime modes:

1. Supabase cloud mode (recommended):
   - Multi-user authenticated model library.
   - Works on static hosting after build.
2. Local API fallback mode:
   - Uses `server/server.js` with local JSON + filesystem storage.
   - Useful for local development without Supabase config.

Mode selection is automatic:
- If `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set -> Supabase mode.
- Otherwise -> local API mode.

## Supabase Setup (Recommended)

### 1) Create project

Create a Supabase project and copy:
- Project URL
- `anon` public key

### 2) Run SQL setup

In Supabase SQL Editor, run:

- `supabase/setup.sql`

This creates:
- `public.car_models` table
- RLS policies (`select/insert/update/delete` per authenticated user)
- Private storage bucket `car-models`
- Storage policies scoped to each user folder (`<user_id>/...`)
- Optional uploader metadata column (`uploaded_by_email`) for origin display

### 3) Add environment variables

Copy `.env.example` to `.env.local` and fill values:

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key
VITE_SUPABASE_STORAGE_BUCKET=car-models
VITE_SUPABASE_MODELS_TABLE=car_models

# Optional, only when using the Node server as a private worker/proxy.
# Use PHOTOGRAMMETRY_API_URL, MESHROOM_BATCH_PATH, or BLENDER_PATH with
# PHOTOGRAMMETRY_LOCAL_MODE=photoRelief.
PHOTOGRAMMETRY_API_URL=https://your-photogrammetry-worker.example/reconstruct
PHOTOGRAMMETRY_API_KEY=your-private-worker-token
PHOTOGRAMMETRY_TIMEOUT_MS=2700000
PHOTOGRAMMETRY_MIN_FRAMES=12
PHOTOGRAMMETRY_MAX_FRAMES=36
PHOTOGRAMMETRY_MAX_PAYLOAD_MB=64

# Local photogrammetry/photo-model mode. Point this to Meshroom's meshroom_batch executable.
MESHROOM_BATCH_PATH=C:\Meshroom-2023.3.0\meshroom_batch.exe
PHOTOGRAMMETRY_LOCAL_MODE=meshroom
PHOTOGRAMMETRY_FALLBACK_MODE=photoRelief
PHOTOGRAMMETRY_PIPELINE=photogrammetryDraft
PHOTOGRAMMETRY_MAX_THREADS=1
PHOTOGRAMMETRY_DESCRIBER_TYPES=sift
PHOTOGRAMMETRY_DESCRIBER_PRESET=low
PHOTOGRAMMETRY_DESCRIBER_QUALITY=low
PHOTOGRAMMETRY_MAX_FEATURES=6000
PHOTOGRAMMETRY_DOWNSCALE=4
PHOTOGRAMMETRY_PREVIEW_FRAME_COUNT=7
PHOTOGRAMMETRY_RELIEF_GRID=52
PHOTOGRAMMETRY_RELIEF_DEPTH=0.34
PHOTOGRAMMETRY_WORK_DIR=server\data\photogrammetry-jobs
PHOTOGRAMMETRY_KEEP_JOBS=false
CORS_ALLOWED_ORIGINS=https://your-github-username.github.io,http://localhost:5173

# Optional: convert Meshroom OBJ output into a lower-poly GLB and create
# a textured scan-preview/photo-relief GLB when Meshroom cannot produce a real mesh.
BLENDER_PATH=C:\Program Files\Blender Foundation\Blender 4.5\blender.exe
PHOTOGRAMMETRY_DECIMATE_RATIO=0.35
```

### 4) Auth settings

Enable Email auth in Supabase Authentication settings.
For first-time signup confirmation and normal password logins afterwards:
- Keep `Confirm email` enabled in `Authentication -> Providers -> Email`.
- Keep your allowed redirect URLs configured for your app.

The app uses email + password authentication:
- Sign up: confirm email once from inbox.
- Log in later: email + password directly (no one-time codes).

For local dev URL, include:
- `http://localhost:5173/car-showroom/`

For production, include your deployed app URL.

## Local Development

1. Install dependencies:

```bash
npm install
```

2. Start app:

```bash
npm run dev
```

3. Open:

- `http://localhost:5173/car-showroom/`

## Deployment

### Static hosting with Supabase mode

1. Configure `VITE_SUPABASE_*` vars in your host.
2. Run `npm run build`.
3. Deploy `dist/`.

A static build can display and upload GLBs through Supabase. Generation requires the Node gateway. Set the GitHub Pages variable `VITE_MODEL_PIPELINE_API_URL` to its HTTPS origin.

### Node hosting with local API mode

1. Run `npm run build`.
2. Run `npm run start`.
3. Open `http://localhost:8787/car-showroom/`.

## Available Scripts

- `npm run dev`: API server + Vite dev server
- `npm run dev:server`: local API server only
- `npm run dev:client`: Vite dev server only
- `npm run build`: production build
- `npm run start`: serve built app + local API mode
- `npm run preview`: Vite preview (no local API)

## Language Support

Language is controlled by URL query param `?lang=en|lt` and toggle button.

- Supported: `en`, `lt`
- Unknown values fall back to `en`
- Home button preserves current language via `?lang=...`

## Model Library Behavior

- Default model cannot be renamed or deleted.
- Upload limit is 40MB per `.glb`.
- In Supabase mode, users must sign in before cloud model management.
- In local API mode, model management requires local server availability.
- Selected model shows its origin in the panel.

## Photogrammetry Capture

The `Scan with camera` button opens a guided mobile-friendly camera flow. It records a short scan and extracts overlapping JPEG keyframes. With the integrated photo worker online, the showroom submits 20–32 views as a generation job, then saves the result to the selected library. The sections below describe the optional legacy local fallback, which requires `MODEL_PIPELINE_LOCAL=true` and a configured Node photogrammetry handler.

Camera access requires HTTPS in production. `localhost` works for local development.

### Local Meshroom Mode

Install Meshroom on the PC that will run the Node server, then set:

```env
MESHROOM_BATCH_PATH=C:\Meshroom-2023.3.0\meshroom_batch.exe
PHOTOGRAMMETRY_LOCAL_MODE=meshroom
PHOTOGRAMMETRY_FALLBACK_MODE=photoRelief
PHOTOGRAMMETRY_PIPELINE=photogrammetryDraft
PHOTOGRAMMETRY_MAX_THREADS=1
PHOTOGRAMMETRY_DESCRIBER_TYPES=sift
PHOTOGRAMMETRY_DESCRIBER_PRESET=low
PHOTOGRAMMETRY_DESCRIBER_QUALITY=low
PHOTOGRAMMETRY_MAX_FEATURES=6000
PHOTOGRAMMETRY_DOWNSCALE=4
PHOTOGRAMMETRY_PREVIEW_FRAME_COUNT=7
PHOTOGRAMMETRY_RELIEF_GRID=52
PHOTOGRAMMETRY_RELIEF_DEPTH=0.34
```

Leave `PHOTOGRAMMETRY_API_URL` empty for this mode so the gateway uses local Meshroom.

Start the app with `npm run dev` or `npm run start`. When the phone submits a scan, the Node server will:

1. Save the captured frames to `server/data/photogrammetry-jobs`.
2. Run `meshroom_batch --input <frames> --pipeline photogrammetryDraft --output <output> --cache <cache>`.
3. Store Meshroom's generated OBJ/MTL/textures or converted GLB under `public/models/uploads`.
4. If Meshroom crashes or finishes without a mesh, use Blender to create a lightweight photo-relief GLB from selected scan frames.
5. Add the generated model to the local model library.

`PHOTOGRAMMETRY_MAX_THREADS` limits AliceVision CPU usage during local runs. The describer settings default to plain SIFT, low quality, and a feature cap because older CPU-only machines can crash with Meshroom's heavier defaults. `PHOTOGRAMMETRY_DOWNSCALE` is passed to Meshroom's `Texturing:downscale` parameter override to keep the first generated model lighter.

When Blender is configured, a failed Meshroom run still returns a model named with `Relief`. That relief is a low-poly 2.5D mesh made from real captured frames, not a solved photogrammetry mesh, but it confirms that phone capture, upload, server processing, and model loading are all working. Set `PHOTOGRAMMETRY_FALLBACK_MODE=photoStack` to use the older stacked-photo preview instead.

### Photo Relief Mode

If Meshroom is too slow or unreliable on your machine, use the photo-only relief mode:

```env
BLENDER_PATH=C:\Program Files\Blender Foundation\Blender 4.5\blender.exe
PHOTOGRAMMETRY_LOCAL_MODE=photoRelief
PHOTOGRAMMETRY_PREVIEW_FRAME_COUNT=7
PHOTOGRAMMETRY_RELIEF_GRID=52
PHOTOGRAMMETRY_RELIEF_DEPTH=0.34
```

This skips Meshroom completely. Blender chooses a representative captured frame, estimates a rough foreground from the photo, cuts a simple silhouette, gives it thickness, applies the original image as a texture, and exports a GLB. It is a quick low-poly approximation, not true reconstructed geometry.

For the most reliable phone test with a PC-hosted Meshroom worker:

1. Run `npm run build`.
2. Run `npm run start`.
3. Expose `http://localhost:8787` through an HTTPS tunnel such as Cloudflare Tunnel or ngrok.
4. Open `https://your-tunnel.example/car-showroom/` on the phone.
5. Tap `Scan with camera`, allow camera access, and select the rear camera if the browser asks.
6. Move slowly around the object in one direction with 60-80% overlap between views.
7. Keep the object large in frame but never cropped, then submit the scan.

This keeps the website, API, and generated OBJ assets on the same HTTPS origin, which is important for phone camera access and browser model loading.

Avoid using the phone as a PC webcam for capture tests when possible. Webcam bridge apps often expose only 480p to the desktop browser, while opening the HTTPS site directly on the phone lets the browser request the real rear camera.

For a lower-poly GLB instead of Meshroom's OBJ output, install Blender and set:

```env
BLENDER_PATH=C:\Program Files\Blender Foundation\Blender 4.5\blender.exe
PHOTOGRAMMETRY_DECIMATE_RATIO=0.35
```

The GTX 750 Ti can be attempted with this low-detail setup, but expect slow jobs and imperfect output. Use a matte object, steady lighting, and a visually textured car/object when possible; shiny paint and glass are difficult for photogrammetry.

### Hosted Worker Mode

For the legacy Node fallback, set `PHOTOGRAMMETRY_API_URL` and optional `PHOTOGRAMMETRY_API_KEY`. The Node server exposes `POST /api/photogrammetry`, proxies the frame payload to the worker, validates the returned GLB, and adds it to the local library.

Hosted workers should return one of these response shapes:

```json
{
  "model": {
    "fileName": "photogrammetry-scan.glb",
    "dataBase64": "BASE64_ENCODED_GLB"
  }
}
```

```json
{
  "modelUrl": "https://your-storage.example/photogrammetry-scan.glb"
}
```

```json
{
  "status": "processing",
  "statusUrl": "https://your-photogrammetry-worker.example/jobs/123"
}
```

## Project Structure

```text
car-showroom/
  public/
    models/
      cars/
        car.glb
      uploads/
  server/
    data/
    scripts/
      obj-to-glb.py
    server.js
  scripts/
    dev.mjs
  src/
    main.js
    style.css
  supabase/
    setup.sql
  .env.example
  index.html
  vite.config.js
```

## Validation Checklist

1. Scene renders without console errors.
2. Default model loads and appears centered.
3. Platform rotation works.
4. Orbit camera + zoom works.
5. Home button is visible and keeps `?lang=...`.
6. Language toggle updates UI text and URL query param.
7. Uploading a `.glb` adds it to selector and loads it.
8. Renaming updates selector label.
9. Deleting removes model and falls back safely when active.
10. Camera scan opens, records keyframes, and handles missing photogrammetry config gracefully.
11. With Meshroom or a configured photogrammetry service, scan-created models are added to the selector and loaded.
