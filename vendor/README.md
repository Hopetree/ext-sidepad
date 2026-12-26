# Vendored third-party libraries

All files in this directory are checked in verbatim (or bundled from the exact
npm release noted below) so the extension runs offline and contains no remote
code. Every license is compatible with MIT distribution; full license texts are
kept next to the corresponding file and summarized in `THIRD_PARTY_NOTICES.md`.

| File | Package | Version | License | Source |
| --- | --- | --- | --- | --- |
| `dataroost-sync.esm.js` | `@dataroost/sync-sdk` (built artifact) | 0.2.0 | MIT | `dataroost/server/dataroost/web/sdk/dataroost-sync.esm.js` (built from `frontend/sync-sdk`) |
| `marked.min.js` | `marked` | 15.0.12 | MIT | `node_modules/marked/marked.min.js` |
| `purify.min.js` | `dompurify` | 3.5.2 | Apache-2.0 OR MPL-2.0 | `node_modules/dompurify/dist/purify.min.js` |
| `js-yaml.min.js` | `js-yaml` | 4.3.3 | MIT | `node_modules/js-yaml/dist/js-yaml.min.js` |
| `highlight.min.js` | `highlight.js` (`lib/common` bundle) | 11.13.0 | BSD-3-Clause | bundled with esbuild 0.25.12 as IIFE exposing `globalThis.hljs` |
| `smol-toml.min.js` | `smol-toml` | 1.9.1 | BSD-3-Clause | bundled with esbuild 0.25.12 as IIFE exposing `globalThis.TOML` |

## Rebuilding the esbuild bundles

The two generated bundles are reproducible from an empty directory:

```bash
npm init -y
npm install marked@15.0.12 dompurify@3.5.2 js-yaml@4.3.3 highlight.js@11.13.0 smol-toml@1.9.1 esbuild@0.25.12

cat > entry-highlight.js <<'JS'
import hljs from 'highlight.js/lib/common';
globalThis.hljs = hljs;
JS

cat > entry-toml.js <<'JS'
import * as TOML from 'smol-toml';
globalThis.TOML = TOML;
JS

npx esbuild entry-highlight.js --bundle --minify --format=iife --target=es2020 --outfile=highlight.min.js
npx esbuild entry-toml.js --bundle --minify --format=iife --target=es2020 --outfile=smol-toml.min.js
```

`dataroost-sync.esm.js` is copied from the DataRoost build output; see the
DataRoost project (`frontend/sync-sdk`, `scripts/build_frontend.sh`) when
upgrading it. Do not load any of these libraries from a remote URL at runtime.
