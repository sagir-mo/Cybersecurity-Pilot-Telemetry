# Pilot System v1.0.0

A local cybersecurity pilot system for OWASP Juice Shop. It combines a research dashboard, a Chrome extension, and a telemetry backend. Docker Compose starts Juice Shop and the backend; data is stored in a persistent Docker volume.

## Requirements

- Docker Desktop with Docker Compose
- Google Chrome 120 or newer

## Setup

1. Copy `.env.example` to `.env` in this folder. The defaults run in **demo mode** with fixed hints and no external AI key.
2. Start the services from this folder:

   ```sh
   docker compose up --build -d
   ```

3. Open the dashboard at [http://localhost:3001/dashboard.html](http://localhost:3001/dashboard.html). Create a rehearsal session and copy its pairing code.
4. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `frontend/extension` from this folder.
5. Open the extension, enter the dashboard pairing code, then open [http://localhost:3000](http://localhost:3000) to use the pilot.

To stop the services, run `docker compose down` from this folder. The collected data volume is preserved. To remove it as well, use `docker compose down -v`.

## Optional live AI hints

Live hints send prompts to Google Gemini and require your own API key. Add these values to `.env`:

```dotenv
PILOT_AI_MODE=live
GEMINI_API_KEY=your-key-here
GEMINI_MODEL=gemini-3.6-flash
```

Then recreate the backend with `docker compose up --build -d`. Keep `.env` private; it is excluded from Git.

## Notes

- The dashboard and Juice Shop ports are bound to localhost.
- The extension requires the backend at `127.0.0.1:3001` and Juice Shop at `localhost:3000` or `127.0.0.1:3000`.
- This is a local pilot system, not a multi-user hosted service.
