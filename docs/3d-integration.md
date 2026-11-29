# Showroom and 3D services

The showroom runs in a browser. Its Node gateway, scanner, blueprint API and worker, texture CLI, and Wheel Studio build run on the Windows PC with the RTX 5060 Ti. The browser uses `GET /api/model-pipelines/capabilities` to enable generation. It checks again while open, disables creation when a required service goes offline, and resumes the saved job when the server returns. Existing models remain viewable through the configured library.

## Repository baselines

GitHub reports `main` as the default for all five repositories. The rollout branch is `integration/showroom-3d` in each repository.

| Repository | Baseline for this rollout |
| --- | --- |
| `car-showroom` | `adomaskny/model-and-scanner` (`dd8563d`) |
| `3d-scanner` | `adomaskny/initial-scanner` (`cb96104`) |
| `3d-from-blueprint` | `main` (`fcd045a`) |
| `3d-texture-mesh` | `main` (`f943c3f`) |
| `3d-wheel-model` | `main` (`fe5bd37`) |

## Runtime setup on the PC

1. Check out the integration branch in each repository and follow its dependency setup. Run the scanner on `127.0.0.1:8000` using the repo's `scripts/run_dev.ps1`. Set `VIDEO_INPUT_ROOTS` to include a staging folder accessible by the scanner and the showroom gateway.
2. In the blueprint environment, set `BLUEPRINT_DATA_ROOT` and `BLENDER_PATH`. For photo reconstruction also set `MESHROOM_ENABLED=true` and `MESHROOM_BATCH_PATH`. Run the two commands below in separate terminals from `3d-from-blueprint`, with the same environment variables. Use port 8001 since the scanner uses 8000.

   ```powershell
   python -m uvicorn app.api:app --host 127.0.0.1 --port 8001
   python -m app.worker
   ```

3. Install the texture project as described in its README. Point `TEXTURE_MESH_CLI` at the installed `mesh-pattern.exe`. If the executable uses a Conda environment that needs activation, start the showroom process from that environment.
4. From `3d-wheel-model/wheel-studio`, run `npm ci` and `npm run build`. Point `WHEEL_STUDIO_DIST` at the resulting `dist` directory.
5. Configure the showroom's `.env.local`. For local testing with a filesystem model library, omit the Supabase variables and set `MODEL_PIPELINE_LOCAL=true`. For cloud storage, configure the same Supabase URL and public key in the gateway and web build, keep local generation mode off, and apply `supabase/setup.sql`.

   ```env
   SCANNER_API_URL=http://127.0.0.1:8000
   SCANNER_UPLOAD_DIR=D:\Files\MyGarage\showroom-uploads
   BLUEPRINT_API_URL=http://127.0.0.1:8001
   TEXTURE_MESH_CLI=H:\github\3d-texture-mesh\.conda-env\Scripts\mesh-pattern.exe
   WHEEL_STUDIO_DIST=H:\github\3d-wheel-model\wheel-studio\dist
   ```

6. Run `npm run dev` from the showroom and open `http://localhost:5173/car-showroom/`. For the production PC server, run `npm run build`, then `npm start`. The Node server listens on loopback port 8787 by default.
7. For a GitHub Pages frontend, point the repository variable `VITE_MODEL_PIPELINE_API_URL` at the PC gateway's public HTTPS origin through your reverse proxy or tunnel. Set the gateway's `CORS_ALLOWED_ORIGINS` to the website's exact origin. Forward `/api/model-pipelines/*` and `/wheel-studio/*` to port 8787. Keep the scanner, blueprint, and local model library endpoints private, and use the authenticated Supabase configuration for the public gateway.

Check `GET /api/model-pipelines/capabilities` on the gateway. A scanner with failing preflight reports video unavailable. Blueprint requires a fresh worker heartbeat and Blender. Photos also require Meshroom. Texture and Wheel Studio become available when the configured executable and build exist. Supabase mode additionally requires the user to sign in.

## Input and output contracts

| Website action | Gateway worker contract | Result |
| --- | --- | --- |
| Video scan | Stage an MP4, MOV or M4V in the scanner's allowed filesystem root. Submit an orbit or turntable preview to `POST /api/v1/jobs`. | Fetch `model.glb` from that scanner job's completed artifacts. |
| Photo scan or camera keyframes | Forward 20–32 overlapping JPEG, PNG or WebP images as multipart `photos` to `POST /v1/photo-jobs`. The worker stages a manifest and performs Meshroom reconstruction and GLB export. | Fetch `model.glb` from `/v1/jobs/{id}/artifacts/model.glb`. |
| Blueprint ZIP | Submit the existing version 1 archive containing `manifest.json` and its referenced images as multipart `file` to `POST /v1/jobs`. | Fetch the exact job's `model.glb` and `wheel-package.zip`. Declared physical dimensions enable wheel design on that vehicle. |
| Apply a texture | Run the existing `mesh-pattern apply` CLI with a chosen built-in pattern on an uploaded static GLB or the active GLB. | Publish `textured.glb` as a new model. |
| Design wheels | Load the selected scaled vehicle's handoff through Wheel Studio's version 1 bridge. | Save the editable `project.json`, wheel-only `design.zip`, or the combined `fitted.glb` from **Apply to showroom**. |
| Add model | Use the existing direct GLB upload. | Save the original GLB in the active library. |

Browser-facing jobs use `POST /api/model-pipelines/jobs/{kind}`, `GET /api/model-pipelines/jobs/{id}`, and fixed artifact names. The gateway maps backend-specific stages to `queued`, `running`, `completed`, `failed`, or `cancelled`. It validates the finished embedded GLB and enforces the library's 40 MB limit before publication. Videos are capped at 250 MB, blueprint ZIP and total photo bytes at 50 MB each, and wheel ZIPs from producers at 48 MB.

Cloud publishing uses the job UUID as the row ID and stores the model at `<user>/generated/<job-id>.glb`. Wheel files live under `<user>/wheels/<model-id>/` using the existing private bucket policies. Local publishing uses the same stable job ID in the JSON library. Job mappings, texture workspaces, and local wheel files live under `MODEL_PIPELINE_DATA_DIR` (default `server/data/model-pipelines`). The scanner, blueprint worker, and gateway each maintain their own runtime contents. Place those folders on a disk with room for datasets and outputs, and apply your retention policy there.

Set `MODEL_LIBRARY_DATA_DIR` to an empty directory to test with an isolated local library. The gateway puts its catalog and uploaded GLBs there. Texture CLI output is logged as `texture.log` in its job workspace.

The browser retains one pending job ID per account and backend origin. It can retry publishing after an interruption without adding a duplicate library row. Wheel Studio validates version, GLB fingerprint, scale, and wheel geometry metadata. Its project and export remain bound to that source GLB.

## Fit wheels in the showroom

1. Select a model with a scaled wheel handoff and choose **Design wheels**.
2. Check the automatic preview from both sides. Under **Wheel placement**, select a wheel and adjust its center, angles, tire size, or trim margins. Choose **Update fit** to see the adjustment.
3. Choose **Apply to showroom** and close Wheel Studio. Toggle **Show fitted wheels** to compare the fitted and original vehicle.

The parent validates `vehicle-applied` against the exact GLB hash from the iframe and stores `fitted.glb` alongside that vehicle's wheel project. Local uploads also check the marker against the source file on disk. The fitted GLB keeps the source coordinate frame and the showroom uses the original vehicle's display transform for both versions. Fused wheels are clipped from the fitted variant and named stock parts are omitted. The wheel-only ZIP and the original GLB remain individually available.

## Integration handoff

- Keep service changes in their owning repository. When changing a shared endpoint, input, status, or artifact, update the showroom adapter, this document, and the relevant repository's `AGENTS.md` in the same rollout.
- Test worker-down and gateway-down states, then recovery. Check that a completed GLB persists across reload. Check a blueprint wheel package, project save/reopen, and design download.
- Record real GPU runs separately from tests using mocked workers or fixture assets. A passing transport test confirms that the pipeline connects and saves outputs. Reconstruction quality depends on the input and the worker's QA.
