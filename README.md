# Local Chat Message — CRC Monitor

## Project structure

- `frontend/` — cinematic website and browser-side interaction code
- `backend/` — Node.js API server and CRC-32 logic
- `database/` — JSON database that persists message history locally

## Run in VS Code

1. Open this folder in VS Code.
2. Open the integrated terminal.
3. Run `npm start`.
4. Open `http://localhost:3000` in a browser.

No `npm install` is required. The project uses only Node.js built-in modules.

## API

- `GET /api/health`
- `GET /api/stats`
- `GET /api/messages`
- `POST /api/messages`
- `POST /api/messages/:id/retransmit`
- `POST /api/verify`
- `GET /api/history.csv`

`database/messages.json` is a small local demonstration database. It updates automatically when a message is sent or retransmitted.
