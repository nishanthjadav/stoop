// MapLibre runs its heavy work in a background worker that must be served as its own file.
// This copies that file from the installed package into public/ so its version always
// matches the library. It runs automatically before `npm run dev` and `npm run build`.

import { copyFile, mkdir } from "node:fs/promises";

const from = new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url);
const to = new URL("../public/maplibre-gl-worker.mjs", import.meta.url);
await mkdir(new URL("../public/", import.meta.url), { recursive: true });
await copyFile(from, to);
