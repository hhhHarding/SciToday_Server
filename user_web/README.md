# SciToday User Web

Vue 3 + TypeScript frontend served by the backend at `/user/`.

Development:

```powershell
npm ci
npm run dev
```

The dev server proxies `/api` to `SCITODAY_API_TARGET` (default
`http://127.0.0.1:5299`). Start a local backend with seeded sample data from the
repository root with `python tools/dev_backend.py`; it uses `.dev-data/` and
writes a login token to `.dev-data/dev_token.txt`.

Production build:

```powershell
.\build.ps1
```

The backend serves `user_web/dist`. The build output and `node_modules` are not
committed. Build before creating a release or copying the backend to a server.
The production frontend and `/api` must use the same HTTPS origin.
