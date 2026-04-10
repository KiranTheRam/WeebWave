# Repository Guidelines

## Project Structure & Module Organization
`src/` contains the React + TypeScript client. `src/main.tsx` boots the app, `src/App.tsx` holds the main UI and recording flow, `src/types.ts` defines shared client types, and `src/assets/` stores bundled images. `server/index.ts` is the Express API entrypoint used for recognition requests. Static PWA files live in `public/` (`manifest.webmanifest`, icons, and `service-worker.js`). Build and tool config stays at the repo root in files such as `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`, `Dockerfile`, and `docker-compose.yml`.

## Build, Test, and Development Commands
Run `npm install` once to install dependencies.

- `npm run dev`: starts Vite on `http://localhost:5173` and the Express server with `tsx watch`.
- `npm run build`: builds the frontend and compiles the server into `dist-server/`.
- `npm run preview`: serves the Vite production bundle locally.
- `npm run start`: runs the compiled production server from `dist-server/index.js`.
- `npm run lint`: runs ESLint across the repo.
- `docker compose up --build`: builds and runs the full production-style stack.

## Coding Style & Naming Conventions
Use TypeScript for both client and server changes. Follow the existing style: 2-space indentation, semicolon-free statements, single quotes, and trailing commas where the formatter leaves them. Use `PascalCase` for React components and TypeScript interfaces, `camelCase` for functions and variables, and `UPPER_SNAKE_CASE` for constants like `HISTORY_STORAGE_KEY`. Keep browser-only code in `src/` and API or environment-aware code in `server/`. Run `npm run lint` before opening a PR.

## Testing Guidelines
There is currently no automated test suite configured. Until one is added, treat `npm run lint` and a full manual check of the upload, microphone, and API flows as the minimum verification bar. When adding tests, place client tests beside the feature or under `src/__tests__/`, and keep server tests near `server/` with names ending in `.test.ts`.

## Commit & Pull Request Guidelines
The current history starts with short, imperative commits (`Initial commit`); keep that style, for example `Add AnimeThemes match scoring`. Keep commits focused and avoid mixing frontend and backend refactors unless they ship one feature. PRs should include a brief summary, manual verification steps, linked issues, and screenshots or recordings for UI changes. Note any `.env` or API-token setup changes explicitly.

## Security & Configuration Tips
Copy `.env.example` to `.env` and keep `AUDD_API_TOKEN` out of version control. Do not commit recorded audio samples, real tokens, or generated build output.
