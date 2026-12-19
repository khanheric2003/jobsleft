import { Router } from 'express';
import { asyncHandler } from '../config.js';
import type { JsonStore } from '../storage/json-store.js';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createDemoAtsRouter(store: JsonStore): Router {
  const router = Router();

  router.get(
    '/demo-ats/:jobId',
    asyncHandler(async (req, res) => {
      const data = await store.read();
      const job = data.jobs.find((j) => j.id === req.params.jobId);
      const title = job?.title ?? 'Software Engineer';
      const company = job?.company ?? 'Demo Company';
      const ats = job?.atsType ?? 'greenhouse';

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Apply — ${escapeHtml(title)} at ${escapeHtml(company)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f6f8fa; margin: 0; padding: 32px 16px; color: #0f172a; }
    .container { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px; box-shadow: 0 4px 16px rgba(15,23,42,0.05); }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #d1fae5; color: #065f46; font-size: 12px; font-weight: 600; margin-bottom: 10px; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .sub { color: #64748b; margin-bottom: 22px; font-size: 14px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    label { font-size: 13px; font-weight: 600; color: #334155; }
    input, select, textarea { padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; font-family: inherit; }
    button[type="submit"] { background: #00d992; color: #052e22; border: none; border-radius: 10px; padding: 12px 20px; font-size: 15px; font-weight: 700; cursor: pointer; width: 100%; margin-top: 8px; }
    button[type="submit"]:hover { background: #00c282; }
    .success { display: none; padding: 16px; border-radius: 10px; background: #ecfdf5; border: 1px solid #6ee7b7; color: #065f46; margin-top: 16px; font-weight: 600; }
  </style>
</head>
<body data-ats="${escapeHtml(ats)}">
  <div class="container">
    <span class="badge">Local Demo Application Portal (${escapeHtml(ats.toUpperCase())})</span>
    <h1>${escapeHtml(title)}</h1>
    <div class="sub">${escapeHtml(company)} · ${escapeHtml(job?.location ?? 'Remote')} — Click the JobsLeft Browser Extension and press <strong>Autofill</strong> to test!</div>
    <form id="application_form" data-ats-form="${escapeHtml(ats)}">
      <div class="grid">
        <div class="field">
          <label for="first_name">First Name *</label>
          <input id="first_name" name="first_name" type="text" required />
        </div>
        <div class="field">
          <label for="last_name">Last Name *</label>
          <input id="last_name" name="last_name" type="text" required />
        </div>
      </div>
      <div class="grid">
        <div class="field">
          <label for="email">Email Address *</label>
          <input id="email" name="email" type="email" required />
        </div>
        <div class="field">
          <label for="phone">Phone *</label>
          <input id="phone" name="phone" type="tel" required />
        </div>
      </div>
      <div class="grid">
        <div class="field">
          <label for="city">City</label>
          <input id="city" name="city" type="text" />
        </div>
        <div class="field">
          <label for="postal_code">Postal Code</label>
          <input id="postal_code" name="postal_code" type="text" />
        </div>
      </div>
      <div class="grid">
        <div class="field">
          <label for="linkedin">LinkedIn URL</label>
          <input id="linkedin" name="linkedin" type="url" />
        </div>
        <div class="field">
          <label for="github">GitHub URL</label>
          <input id="github" name="github" type="url" />
        </div>
      </div>
      <div class="grid">
        <div class="field">
          <label for="work_auth">Are you legally authorized to work?</label>
          <select id="work_auth" name="work_auth">
            <option value="">Select...</option>
            <option value="Yes">Yes</option>
            <option value="No">No</option>
          </select>
        </div>
        <div class="field">
          <label for="sponsorship">Will you require sponsorship?</label>
          <select id="sponsorship" name="sponsorship">
            <option value="">Select...</option>
            <option value="No">No</option>
            <option value="Yes">Yes</option>
          </select>
        </div>
      </div>
      <div class="grid">
        <div class="field">
          <label for="salary">Expected Annual Salary</label>
          <input id="salary" name="salary" type="text" />
        </div>
        <div class="field">
          <label for="start_date">Earliest Start Date</label>
          <input id="start_date" name="start_date" type="text" />
        </div>
      </div>
      <div class="field">
        <label for="resume">Resume / CV *</label>
        <input id="resume" name="resume" type="file" />
      </div>
      <div class="field">
        <label for="cover_letter">Cover Letter / Additional Information</label>
        <textarea id="cover_letter" name="cover_letter" rows="4"></textarea>
      </div>
      <button type="submit" id="submit_app">Submit Application</button>
    </form>
    <div id="submit-confirmation" class="success">Application submitted successfully! Your JobsLeft Application Tracker has been updated.</div>
  </div>
  <script>
    document.getElementById('application_form').addEventListener('submit', function(e) {
      e.preventDefault();
      document.getElementById('submit-confirmation').style.display = 'block';
    });
  </script>
</body>
</html>`);
    }),
  );

  return router;
}
