# AGENTS.md

Guidance for coding agents working in this repository.

## Mission

Maintain and improve the 3D car showroom with stable behavior, clean visuals, and fast iteration.

## Cross-repository work

Read [the integration contract and runbook](docs/3d-integration.md) before changing a generation workflow. The five repositories use separate working trees and matching `integration/showroom-3d` branches for this rollout.

- Showroom owns the browser, backend readiness, account identity, input staging, job-to-model mapping, and library persistence. `src/model-pipelines.js` and `server/model-pipelines.js` are the browser and gateway entry points.
- `3d-scanner` owns video reconstruction and job artifacts. `3d-from-blueprint` owns drawing/photo reconstruction and vehicle wheel handoffs. `3d-texture-mesh` owns the mesh pattern CLI. `3d-wheel-model` owns its iframe and design export.
- Update the producer, showroom adapter, and this contract together when changing an input, status, artifact name, size limit, coordinate frame, or schema version. Give the consumer change a compatible transition when existing saved jobs or models are affected.
- Keep worker URLs and filesystem paths in the gateway. Browser generation and the embedded Wheel Studio depend on the gateway readiness response. All cloud job/artifact access is verified against the signed-in Supabase user.
- Verify a completed job reaches the model selector and persists after a reload. Test both worker-down and gateway-down states. Record which checks used real tools and which used fixtures or mocks.

## Cross-repository work

Read [the integration contract and runbook](docs/3d-integration.md) before changing a generation workflow. The five repositories use separate working trees and matching `integration/showroom-3d` branches for this rollout.

- Showroom owns the browser, backend readiness, account identity, input staging, job-to-model mapping, and library persistence. `src/model-pipelines.js` and `server/model-pipelines.js` are the browser and gateway entry points.
- `3d-scanner` owns video reconstruction and job artifacts. `3d-from-blueprint` owns drawing/photo reconstruction and vehicle wheel handoffs. `3d-texture-mesh` owns the mesh pattern CLI. `3d-wheel-model` owns its iframe and design export.
- Update the producer, showroom adapter, and this contract together when changing an input, status, artifact name, size limit, coordinate frame, or schema version. Give the consumer change a compatible transition when existing saved jobs or models are affected.
- Keep worker URLs and filesystem paths in the gateway. Browser generation and the embedded Wheel Studio depend on the gateway readiness response. All cloud job/artifact access is verified against the signed-in Supabase user.
- Verify a completed job reaches the model selector and persists after a reload. Test both worker-down and gateway-down states. Record which checks used real tools and which used fixtures or mocks.

## Current Stack

The showroom receives `vehicle-applied` from Wheel Studio. Check the exact source GLB hash before persisting `fitted.glb`, and display the fitted variant using the original vehicle's transform. Verify the original/fitted toggle and project restore across reloads.

- Vite + Three.js
- Vanilla JS modules
- Single-page app rendered into `index.html`

## Core Files

- `src/main.js`: 3D scene setup, loading, lighting, animation, controls
- `src/style.css`: UI overlays and page-level styling
- `index.html`: canvas and overlay DOM
- `public/models/cars/car.glb`: default car asset path

## Current UX Expectations

- Language is controlled by URL query param `?lang=en|lt`.
- In-page language toggle button is visible (top-right) and switches `EN`/`LT` without reloading scene.
- Home button keeps current language by including `?lang=...` in its URL.

## Development Rules

1. Keep the app runnable with:
   - `npm run dev`
   - `npm run build`
2. Preserve model loading from `/models/cars/car.glb` unless explicitly changing requirements.
3. Avoid breaking OrbitControls interactions.
4. Prefer incremental visual changes over large rewrites.
5. Keep runtime dependencies minimal.

## Editing Expectations

1. Before major refactors, document intent in PR/commit notes.
2. If changing model path conventions, update README in same change.
3. When adding new overlays/UI, keep canvas unobstructed on mobile.
4. Preserve accessibility basics for interactive UI (visible labels, focusable controls where relevant).

## Validation Checklist

After code changes, run:

```bash
npm run build
```

Manual checks:
1. Scene renders without console errors.
2. Car model loads and appears centered.
3. Platform rotation works.
4. Camera orbit/zoom works.
5. Home button is visible and link works.
6. Language toggle is visible and updates UI text + URL query param.

## Performance Notes

- Three.js bundle size warning is acceptable for now.
- Prefer texture optimization and asset-size reductions before code-splitting complexity.

## Safe Change Areas

- Lighting and material tuning in `src/main.js`
- UI polish in `src/style.css`
- Additional static assets under `public/`

## Risky Change Areas

- Render loop structure
- Camera/control constraints
- GLTF loading and transform normalization logic

## If You Add Features

When adding features (paint selector, car switching, environment controls), include:
1. A minimal default state that does not break current flow.
2. README updates for usage.
3. Build verification results in change notes.
