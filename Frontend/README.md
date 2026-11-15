# Water-Saver Planner (UI)

Vite + React + Leaflet. Pages: landing, planner (map + GPS + form), plan preview.

```
npm install
npm run dev
```

Open the local URL shown. GPS works on localhost or HTTPS.
The plan page calls the backend (`POST /api/`). All network calls are in `src/api.js`. Copy `.env.example` to `.env` to change the API URL; the backend must allow CORS from the Vite origin.
