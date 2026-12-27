# NUSHub frontend

React and TypeScript frontend for the student community, module discovery, study groups, chat, privacy controls and grounded AI assistant.

## Development

```bash
npm ci
npm run dev
```

Set `VITE_API_URL=http://localhost:5000` in `.env`. Optional Google Sign-In uses `VITE_GOOGLE_CLIENT_ID`. Keep server secrets out of Vite variables.

```bash
npm run lint
npm test
npm run build
```

The authenticated browser acceptance suite is `scripts/community-browser-check.mjs`. It requires the isolated PostgreSQL/Redis fixture and Chromium, as configured in [CI](../.github/workflows/ci.yml).

See the [root README](../README.md) for backend setup, architecture and project status.
