# JobsLeft

> **Don't let the jobs left you anymore.**
> Self-hosted, privacy-first job search copilot with multi-user SQLite isolation, truthful local AI resume tailoring (Ollama), competency matrix auditing, and a Chromium/Edge MV3 autofill extension.

---

## Features

- **Multi-User Isolated Workspaces**: Each user gets their own SQLite database (`data/users/<userId>/store.db` in WAL mode) with scrypt-hashed passwords and `HttpOnly` session cookies.
- **Full Resume Parser (PDF / DOCX / TXT)**: Uploads are automatically parsed into structured Summary, Experience, Projects, Technical Skills, Education, and Certifications — with embedded `/URI` hyperlink extraction.
- **Competency Matrix & Closed-Loop Tailoring**: Compare your **Primary** vs. **Tailored** resume against every JD responsibility, then selectively align missing ATS competencies.
- **Anti-Hallucination Truthfulness Guard**: Strict & Balanced modes prevent the LLM from fabricating employers, metrics, or cloud providers not present in your base resume.
- **1-Page PDF & DOCX Auto-Fit**: Clean typography (`Plus Jakarta Sans` + `Inter`), editable resume sections, and automatic 1-page layout fitting.
- **Bring Your Own Ollama (BYO-Ollama)**: Host runs a lightweight default model (protected by a concurrency queue); any user can point **Profile & Settings** to their own local or remote Ollama endpoint.
- **Chrome & Edge MV3 Companion Extension**: 1-click job import from LinkedIn/Indeed/career sites, ATS form autofill (Workday, Greenhouse, Lever, Ashby, and generic forms), automatic tailored PDF attachment, and Review-Before-Submit mode.

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js >= 22.5.0** (uses built-in `node:sqlite`, zero native C++ build tools required)
- **Ollama** (optional — deterministic local fallbacks work offline; recommended model: `qwen2.5:14b-instruct` or `qwen2.5:3b` on Raspberry Pi)

### Install & Run
```bash
git clone <your-repo-url> jobsleft
cd jobsleft
cp .env.example .env
npm install
npm run build
npm run zip:extension
npm start
```

Open **http://127.0.0.1:4311** in your browser.
- The first account you create becomes the **Owner** account.
- To let the extension retrieve saved site login credentials, set `EXTENSION_API_TOKEN` in `.env`
  to a strong random value (for example, `openssl rand -hex 32`) and enter the same token in the
  extension popup when connecting.

### Development Mode
```bash
# Terminal 1: Backend (Express + SQLite)
npm run dev:backend

# Terminal 2: Frontend (Vite HMR)
npm run dev:frontend
```

---

## Installing the Browser Extension (Chrome / Edge)

1. Run `npm run build:extension` (or click **Download Extension (.zip)** on the JobsLeft landing page and unzip it).
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select `dist/extension` (or the unzipped folder).
4. Open the **JobsLeft** extension popup, enter your JobsLeft server URL (e.g., `http://127.0.0.1:4311` or your Cloudflare Tunnel URL), and sign in.

---

## Hosting on Raspberry Pi 5 (16GB) + Cloudflare Tunnel

See the full step-by-step guide in [`deploy/RASPBERRY_PI_DEPLOY.md`](deploy/RASPBERRY_PI_DEPLOY.md), including:
- `systemd` service setup (`deploy/jobsleft.service`)
- Cloudflare Tunnel (`cloudflared`) HTTPS ingress
- Daily SQLite WAL-safe backups (`npm run backup`)
- Host Ollama concurrency tuning (`MAX_CONCURRENT_LLM_JOBS=2`)

---

## Useful Commands

| Command | Description |
| --- | --- |
| `npm run typecheck` | Run TypeScript type-checking across backend, frontend, extension, and tests |
| `npm run build` | Build backend, frontend, and browser extension |
| `npm run zip:extension` | Package `dist/extension/` into `dist/jobsleft-extension.zip` |
| `npm run backup` | Create a safe SQLite backup in `backups/YYYY-MM-DD/` |
| `npm run test:unit` | Run unit tests (Vitest) |
| `npm run test:integration` | Run backend API integration tests (Vitest) |
| `npm run test:e2e` | Run Playwright end-to-end tests |

---

## Privacy & Security

See [`PRIVACY.md`](PRIVACY.md) for details on how JobsLeft stores user data, passwords, and Ollama requests.

## License

MIT — see [`LICENSE`](LICENSE).
