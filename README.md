# WeebWave

WeebWave is a full-stack progressive web app that listens to a short music sample, identifies the track, checks whether it appears in anime theme metadata, and reports whether the song was used as an opening, ending, insert, or another theme type.

## Stack

- React + TypeScript + Vite for the client
- Express + TypeScript for the recognition API
- [AudD](https://docs.audd.io/) for song identification
- [AnimeThemes](https://api.animethemes.moe) for anime-theme metadata

## Setup

1. Copy `.env.example` to `.env`.
2. Add your AudD API token to `AUDD_API_TOKEN`.
3. Install dependencies with `npm install`.
4. Start the app with `npm run dev`.

The client runs on `http://localhost:5173` and proxies API requests to the Express server on `http://localhost:8787`.

## Scripts

- `npm run dev` starts the Vite client and the Express API together.
- `npm run build` builds the client bundle and compiles the server into `dist-server/`.
- `npm run start` serves the production build from the compiled Express server.
- `npm run lint` runs ESLint.

## Docker Compose

1. Copy `.env.example` to `.env`.
2. Set `AUDD_API_TOKEN` in `.env`.
3. Run `docker compose up --build`.
4. Open `http://localhost:8787`.

The compose stack builds a single production image that serves both the PWA frontend and the Express API. If you want a different host port, change `PORT` in `.env` before starting Compose.

## PWA notes

- The app includes a web manifest and a service worker, so it can be installed from a mobile browser.
- On phones, a PWA can capture microphone audio but not protected system audio from another app. In practice that means the most reliable flow is pointing the phone at a speaker or uploading a clip.
- The `Listen now` microphone flow only works on a secure origin such as `https://your-domain` or `http://localhost`. If you open the app from another device over plain `http://192.168.x.x`, browsers like Safari and Chrome will hide `navigator.mediaDevices`.

## Recognition flow

1. The client records about 8 seconds of audio with `MediaRecorder`, or accepts an uploaded clip.
2. The Express API sends the clip to AudD for track recognition.
3. If a song is found, the API queries AnimeThemes by title and ranks likely anime-theme matches using title and artist similarity.
4. The UI shows either standard song details or the anime usage details when a theme match is found.
