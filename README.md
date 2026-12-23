<div align="center">
  <img src="public/jobsleft-logo.png" alt="JobsLeft Logo" width="88" height="88" />
  <h1>JobsLeft</h1>
  <p><strong>Don't let the job offers left you anymore.</strong></p>
  <p>Privacy-first, local-first job search copilot with truthful AI resume tailoring (Ollama or Commercial LLM APIs), competency matrix auditing, 1-page PDF/DOCX export, and a Chrome/Edge MV3 autofill extension.</p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.5" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 18" />
    <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 6" />
    <img src="https://img.shields.io/badge/Express-4-000000?style=flat-square&logo=express&logoColor=white" alt="Express" />
    <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 16" />
    <img src="https://img.shields.io/badge/Ollama-Local%20AI-000000?style=flat-square&logo=ollama&logoColor=white" alt="Ollama" />
    <img src="https://img.shields.io/badge/Chrome%20%2F%20Edge-MV3%20Extension-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome/Edge MV3" />
    <img src="https://img.shields.io/badge/License-MIT-00E599?style=flat-square" alt="MIT License" />
  </p>
  <p><sub><em>JobsLeft is an independent open-source portfolio project and is not affiliated with or endorsed by Jobright.</em></sub></p>
</div>

---

## Features

- **PostgreSQL 16 Multi-User Isolation (with Zero-Setup Local Fallback)**: Uses **PostgreSQL 16** (`docker compose`) for isolated multi-user workspaces, with an automatic built-in `node:sqlite` fallback when running locally without `DATABASE_URL`.
- **Flexible AI Providers (Ollama or Commercial LLM API)**:
  - **Local Ollama (Free & Private)**: Auto-scans your installed local Ollama models (e.g. `qwen2.5:14b-instruct`, `qwen2.5:3b`, `llama3.1:8b`) with a dropdown picker in **Settings**.
  - **Commercial LLM API**: Toggle to **OpenAI**, **Google Gemini**, **Anthropic Claude**, **Groq**, **OpenRouter**, or any OpenAI-compatible API — API keys are encrypted at rest (AES-256-GCM) and never returned in plaintext.
- **Full Resume Parser (PDF / DOCX / TXT)**: Uploading your resume automatically parses Summary, Experience, Projects, Technical Skills, Education, and Certifications (including embedded hyperlinks) and pre-fills your **Profile** autofill fields.
- **Competency Matrix & Closed-Loop Tailoring**: Compare your **Primary** vs. **Tailored** resume against every job responsibility, then selectively align missing ATS skills.
- **Anti-Hallucination Truthfulness Guard**: Strict & Balanced modes prevent the AI from fabricating employers, metrics, or tools not present in your base resume.
- **1-Page PDF & DOCX Auto-Fit**: Clean ATS-friendly typography, editable sections, version history, and automatic 1-page layout fitting.
- **Chrome & Edge MV3 Companion Extension**: 1-click job import from LinkedIn, Indeed, and career sites; ATS form autofill (Workday, Greenhouse, Lever, Ashby, and generic forms); automatic tailored PDF attachment; and Review-Before-Submit mode.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, TypeScript, Vite 6, Plus Jakarta Sans & Inter |
| **Backend** | Node.js 22+, Express 4, TypeScript, AES-256-GCM & scrypt auth |
| **Database** | PostgreSQL 16 (`pg`, primary) with automatic built-in `node:sqlite` fallback for zero-setup local runs |
| **AI & Document Processing** | Ollama (local LLM), OpenAI / Gemini / Anthropic / Groq / OpenRouter APIs, `pdf-parse`, `pdfkit`, `docx`, `adm-zip` |
| **Browser Extension** | Chromium / Edge Manifest V3, esbuild |
| **Testing & CI/CD** | Vitest (unit & integration), Playwright (E2E), Docker Compose, GitHub Actions, GitHub Codespaces |

---

## Quick Start (Individual / Local Use)

### Prerequisites
- **Node.js >= 22.5.0** (uses built-in `node:sqlite`, no external database or native C++ build tools needed)
- **Ollama** *(optional, recommended for free local AI — or use a Commercial LLM API key in **Settings**)*

### 1. Install Ollama & Download a Model *(Recommended)*
1. **Download & install Ollama**:
   - **Windows / macOS**: Download the installer from [ollama.com/download](https://ollama.com/download) and run it.
   - **Linux / Raspberry Pi**:
     ```bash
     curl -fsSL https://ollama.com/install.sh | sh
     ```
2. **Download a model** in your terminal (pick one based on your RAM/GPU):
   ```bash
   # Best quality (recommended for 16GB+ RAM / dedicated GPU)
   ollama pull qwen2.5:14b-instruct

   # Fast & lightweight (recommended for 8GB RAM laptops or Raspberry Pi 5)
   ollama pull qwen2.5:3b
   ```
3. **Verify Ollama is running** and your model is installed:
   ```bash
   ollama list
   ```
   *(Ollama runs automatically in the background at `http://127.0.0.1:11434`. If you skip Ollama, JobsLeft still works using a Commercial LLM API key in **Settings** or offline deterministic fallbacks.)*

### 2. Clone, Build & Run
```bash
git clone https://github.com/khanheric2003/jobsleft.git
cd jobsleft
cp .env.example .env
npm install
npm run build
npm run zip:extension
npm start
```

Open **http://127.0.0.1:4311** in your browser.

### 3. First-Time Setup
1. **Upload your resume**: Open the **Resume** tab and upload your PDF, DOCX, or TXT resume — it will automatically be parsed and set as your **Primary** resume, populating your **Profile** autofill fields.
2. **Complete Profile & Autofill**: Open the **Profile** tab to review your contact info, work authorization, and optional **Advanced Autofill** answers.
3. **Choose your AI model**: Open the **Settings** tab, click **Scan Models** to pick any installed local Ollama model from the dropdown, or toggle to **Commercial LLM API** to use OpenAI, Gemini, Claude, Groq, or OpenRouter.
4. **Optional `.env` extension token**: To let the extension retrieve saved site login credentials from `.env`, set `EXTENSION_API_TOKEN` in `.env` to a random value (e.g. `openssl rand -hex 32`) and enter the same token in the extension popup.

---

## Installing the Browser Extension (Chrome / Edge / Firefox)

### Option A — Local Self-Hosted Build *(Pre-configured for `http://127.0.0.1:4311`)*
1. Run `npm run build:extension` (already included in `npm run build`).
2. **Chrome / Edge**:
   - Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
   - Click **Load unpacked** and select `dist/extensions/v<version>/local/chrome` (or `local/edge`).
3. **Firefox**:
   - Open `about:debugging#/runtime/this-firefox` → click **Load Temporary Add-on...** → select `dist/extensions/v<version>/local/firefox/manifest.json`.
4. Open the **JobsLeft** extension — it defaults directly to `http://127.0.0.1:4311`.

### Option B — Browser Store / Public Extension *(Default: `https://jobsleft.khanh-bui.com`)*
- If you install JobsLeft from the Chrome Web Store, Microsoft Edge Add-ons, Firefox Add-ons, or the landing page `.zip`, the extension defaults to **`https://jobsleft.khanh-bui.com`**.
- To connect it to your own local server instead, open the extension side panel, change the Backend URL at the bottom to **`http://127.0.0.1:4311`**, and click **Connect**.

---

## Development Mode

```bash
# Terminal 1: Backend (Express + SQLite)
npm run dev:backend

# Terminal 2: Frontend (Vite HMR)
npm run dev:frontend
```

You can also preview any branch in the cloud with **GitHub Codespaces** (`.devcontainer/devcontainer.json` is preconfigured for Node 22 + port `4311`).

---

## Optional: Self-Hosting with Docker Compose & PostgreSQL

For multi-user self-hosting (e.g. on a Raspberry Pi 5 or VPS with Cloudflare Tunnel):

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD, OLLAMA_MODEL, and ALLOWED_ORIGINS in .env
docker compose up -d --build
```

- Runs `postgres:16-alpine` (bound to `127.0.0.1:5432`) alongside `jobsleft` (bound to `127.0.0.1:4311`).
- To migrate existing local SQLite data into PostgreSQL, run `npm run migrate:pg`.

---

## Useful Commands

| Command | Description |
| --- | --- |
| `npm start` | Start the built JobsLeft server on `http://127.0.0.1:4311` |
| `npm run typecheck` | Run TypeScript type-checking across backend, frontend, extension, and tests |
| `npm run build` | Build backend, frontend, and browser extension |
| `npm run zip:extension` | Package Chrome, Edge & Firefox zips under `dist/extensions/v<version>/` and `dist/jobsleft-extension.zip` |
| `npm run backup` | Create a safe SQLite backup in `backups/YYYY-MM-DD/` |
| `npm run migrate:pg` | Migrate local SQLite data into PostgreSQL (`DATABASE_URL`) |
| `npm run test:unit` | Run unit tests (Vitest) |
| `npm run test:integration` | Run backend API integration tests (Vitest) |
| `npm run test:e2e` | Run Playwright end-to-end tests |

---

## Privacy & Security

See [`PRIVACY.md`](PRIVACY.md) for details on how JobsLeft handles local data, passwords, and AI requests.

## License

MIT — see [`LICENSE`](LICENSE).
