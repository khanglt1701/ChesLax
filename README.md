# Cheslax Lite

Static React 19 + Vite 7 app. One-device play, AI, and local stats do not need an account or a database. Two-device rooms use Firebase Realtime Database. Preferences stay in `localStorage` under the `cheslax_lite_` prefix.

The full Cheslax app remains on `main`. This branch is the lightweight version.

## Requirements

- Node.js 20+

## Local development

```bash
npm install
npm run dev
```

Vite serves the app on port 5173. One-device play and AI work without Firebase. Copy `.env.example` to `.env` and fill in the Firebase web config before using two-device rooms.

```bash
npm run typecheck
npm test
npm run build
npm run preview
```

## Deploy on Vercel

1. Connect this repository to a dedicated Cheslax Lite project in Vercel. Leave **Root Directory** at the repository root.
2. Under **Settings > Environments > Production > Branch Tracking**, select `feature/cheslax-lite` so pushes to Lite deploy to its production URL.
3. Use the build settings from `vercel.json`. Vercel installs with `npm ci`, runs `npm test && npm run build`, and publishes `dist` only after both commands succeed.
4. If using online rooms, set the `VITE_FIREBASE_*` variables from `.env.example` in the target Vercel environment. Enable Firebase Anonymous sign-in, add the deployment domain to Authorized domains, and publish `database.rules.json` in Firebase Realtime Database.
5. Push to `feature/cheslax-lite` and check the deployment in Vercel. Test a direct link such as `/games/chess` or `/settings` to verify the SPA rewrite.

## What is stored locally

| Key | Contents |
| --- | --- |
| `cheslax_lite_recent_room` | Last online room code |
| `cheslax_lite_theme` | Light or dark |
| `cheslax_lite_chess_appearance` | Board and piece set |
| `cheslax_lite_chess_settings` | Chess opponent, level, clock |
| `cheslax_lite_caro_settings` | Caro opponent and level |
| `cheslax_lite_co_tuong_settings` | Cờ tướng opponent and level |
| `cheslax_lite_co_ganh_settings` | Cờ Gánh opponent and level |
| `cheslax_lite_oanquan_theme` | Ô ăn quan board theme |
| `cheslax_lite_stats` | Local win/draw counts and recent results |
| `cheslax_lite_imposter_session` | Current Kẻ giả mạo session (`sessionStorage`) |
| `cheslax_lite_werewolf_session` | Current Werewolf card-dealing session (`sessionStorage`) |

Missing or corrupt values fall back to defaults. The app still runs if storage is blocked.
