# JobsLeft Privacy Policy

JobsLeft is a **self-hosted, privacy-first** application. All data stays on the server you choose to run (for example, your local machine or Raspberry Pi).

## What Data Is Stored
- **Account Credentials**: Your username/email, display name, and a salted `scrypt` password hash are stored in `data/auth.db`. Plaintext passwords are never stored.
- **Workspace Data**: Your resumes, autofill profile, saved jobs, competency audits, cover letters, and application tracker are stored in your isolated per-user SQLite database (`data/users/<userId>/store.db`).
- **Browser Extension**: The Chrome/Edge extension stores only your configured JobsLeft backend URL, session bearer token, active job selection, and submission mode in `chrome.storage.local`. It only communicates with the JobsLeft server URL you configure and the ATS/job pages where you explicitly trigger scan or autofill actions.

## AI / LLM Processing
- By default, AI resume tailoring, competency audits, and cover letter generation are sent to the host's local **Ollama** instance (no third-party cloud LLM APIs).
- If you configure a custom **Ollama Base URL** in **Profile & Settings**, your AI prompts are sent only to the endpoint you specify.

## No Tracking or Telemetry
- JobsLeft does not include third-party analytics, ad trackers, or telemetry beacons.
- You can export or delete your local SQLite database files at any time.
