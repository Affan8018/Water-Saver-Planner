# Water-Saver Planner

## Pitch

Water-Saver Planner helps farmers make more informed seasonal water decisions. Enter a crop and field details to see an estimated water budget, practical water-saving actions, and how the plan compares with the available water.

> Crop-water, cost, and action-saving figures are planning estimates, not verified field measurements or guaranteed outcomes. Confirm recommendations and current scheme eligibility with a local agriculture advisor.

## User interface

- **Explore:** Browse crop, soil, water-source, and irrigation information, and try a quick crop-water estimate.
- **Plan a field:** Choose a crop, land area, soil, and water source; locate the field on a map or search for a Karnataka place; and optionally enter a budget and water reserve.
- **Review the plan:** See the estimated water budget, viability indicator, rainfall and weather context, and ranked actions with estimated costs and savings. The report can be printed or downloaded from the browser.
- **Keep field records:** Use the irrigation tracker and saved-field tools to keep local planning notes on the device.

The interface includes Kannada support for parts of the experience. Weather and place lookup require an internet connection; the planner also labels illustrative or cached weather data.

## Architecture

```text
React + Vite frontend
  ├─ Field-planning UI, maps, local records, and result report
  ├─ Open-Meteo: location weather forecast
  ├─ OpenStreetMap Nominatim: optional place search
  └─ Django REST API: /api/plan/
       ├─ Crop water, crop cost, and irrigation-method JSON reference data
       ├─ Water-budget and action-cost calculations
       └─ Optional Groq/Gemini model for action ranking
```

- **Frontend:** React 18, Vite, Leaflet, and React-Leaflet. Its development server proxies `/api` requests to Django at `http://127.0.0.1:8000`.
- **Backend:** Django REST Framework serves the planning API. Reference data is stored in `Backend/API/data/`; SQLite is the default database.
- **Planning:** The backend calculates water and cost estimates from its reference data. AI ranking is optional; if no model is configured or a model response cannot be used, the backend falls back to reference-based method ranking.
- **Weather and location:** The frontend fetches field weather from Open-Meteo and can search places through OpenStreetMap Nominatim.

## Run locally

You will need Python 3.12 or newer, Node.js 18 or newer, and npm.

### 1. Start the backend

From the repository root:

```bash
cd Backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

On Windows, activate the environment with `.venv\Scripts\activate` instead.

The API will be available at `http://127.0.0.1:8000/`. The frontend uses `POST /api/plan/`; the backend also exposes `GET /api/catalog/`.

### 2. Start the frontend

In a second terminal, from the repository root:

```bash
cd Frontend
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`). With the default Vite proxy, no frontend API URL setting is needed.

If the backend is hosted at a different address, set `VITE_API_BASE_URL` in a `Frontend/.env.local` file, for example:

```dotenv
VITE_API_BASE_URL=http://127.0.0.1:8000
```

Restart Vite after changing environment settings.

### Optional AI action ranking

AI is not required to run the project. To enable model-assisted action ranking, create `Backend/.env` and add one or both provider keys:

```dotenv
GROQ_API_KEY=your-groq-api-key
GEMINI_API_KEY=your-gemini-api-key
```

The backend tries Groq first when configured, then Gemini. Do not commit `.env` files or API keys. If neither key is set, plans use the backend's reference-based ranking.

## Data and limitations

Crop water needs, cultivation costs, and method costs/savings come from the reference JSON files in `Backend/API/data/`. Forecasts and scheme suggestions may be incomplete or change over time. Treat all outputs as estimates; confirm local conditions, costs, and government-program details before making decisions.
