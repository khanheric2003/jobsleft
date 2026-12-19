import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedFileUpload {
  fieldName: string;
  filename: string;
  mimeType: string;
  size: number;
  textSnippet: string;
  base64: string;
}

export interface RecordedSubmission {
  ats: string;
  receivedAt: string;
  fields: Record<string, string | string[]>;
  file: RecordedFileUpload | null;
}

export interface MockJobPortalOptions {
  username?: string;
  password?: string;
}

export interface MockJobPortalServer {
  baseUrl: string;
  port: number;
  submissions: RecordedSubmission[];
  getStats: () => { loginPageHits: number; loginAttempts: number; activeSessions: number };
  reset: (opts?: { resetSessions?: boolean }) => void;
  close: () => Promise<void>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!headerValue) return cookies;
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function parseMultipartFormData(
  body: Buffer,
  contentType: string,
): { fields: Record<string, string | string[]>; file: RecordedFileUpload | null } {
  const fields: Record<string, string | string[]> = {};
  let uploadedFile: RecordedFileUpload | null = null;

  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  const boundary = boundaryMatch?.[1] || boundaryMatch?.[2];
  if (!boundary) {
    return { fields, file: null };
  }

  const delimiter = Buffer.from(`--${boundary}`);
  let pos = body.indexOf(delimiter);
  while (pos !== -1) {
    const partStart = pos + delimiter.length;
    // End boundary "--"
    if (body.subarray(partStart, partStart + 2).toString('utf8') === '--') {
      break;
    }

    const headerStart =
      body.subarray(partStart, partStart + 2).toString('utf8') === '\r\n'
        ? partStart + 2
        : partStart;
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd === -1) break;

    const headerText = body.subarray(headerStart, headerEnd).toString('utf8');
    const contentStart = headerEnd + 4;
    const nextDelimiter = body.indexOf(delimiter, contentStart);
    if (nextDelimiter === -1) break;

    // Strip trailing \r\n before delimiter
    let contentEnd = nextDelimiter;
    if (contentEnd >= 2 && body[contentEnd - 2] === 0x0d && body[contentEnd - 1] === 0x0a) {
      contentEnd -= 2;
    }
    const partData = body.subarray(contentStart, contentEnd);

    const nameMatch = headerText.match(/name="([^"]+)"/i);
    const filenameMatch = headerText.match(/filename="([^"]*)"/i);
    const partMimeMatch = headerText.match(/content-type:\s*([^\r\n]+)/i);

    const fieldName = nameMatch?.[1];
    if (fieldName) {
      if (filenameMatch && filenameMatch[1]) {
        uploadedFile = {
          fieldName,
          filename: filenameMatch[1],
          mimeType: partMimeMatch?.[1]?.trim() || 'application/octet-stream',
          size: partData.length,
          textSnippet: partData.toString('utf8').slice(0, 200),
          base64: partData.toString('base64'),
        };
      } else {
        const value = partData.toString('utf8');
        const existing = fields[fieldName];
        if (existing === undefined) {
          fields[fieldName] = value;
        } else if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          fields[fieldName] = [existing, value];
        }
      }
    }

    pos = nextDelimiter;
  }

  return { fields, file: uploadedFile };
}

function renderLayout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 760px; margin: 2rem auto; padding: 0 1rem; color: #111827; }
    .card { border: 1px solid #d1d5db; border-radius: 8px; padding: 1.5rem; background: #fff; }
    .field { margin-bottom: 1rem; display: flex; flex-direction: column; gap: 0.35rem; }
    label { font-weight: 600; font-size: 0.9rem; }
    input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"], input[type="password"], select, textarea {
      padding: 0.5rem; border: 1px solid #9ca3af; border-radius: 4px; font-size: 0.95rem;
    }
    .radio-group { display: flex; gap: 1rem; align-items: center; }
    button { padding: 0.6rem 1.2rem; border-radius: 6px; border: 0; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
    button.secondary { background: #4b5563; }
    .error { color: #b91c1c; font-weight: 600; margin-bottom: 1rem; }
    .step-badge { font-size: 0.85rem; color: #4b5563; margin-bottom: 0.75rem; }
    .hidden { display: none; }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

function renderStandardFields(prefix: string): string {
  return `
    <div class="field">
      <label for="${prefix}_first_name">First Name</label>
      <input id="${prefix}_first_name" name="firstName" type="text" required />
    </div>
    <div class="field">
      <label for="${prefix}_last_name">Last Name</label>
      <input id="${prefix}_last_name" name="lastName" type="text" required />
    </div>
    <div class="field">
      <label for="${prefix}_email">Email</label>
      <input id="${prefix}_email" name="email" type="email" required />
    </div>
    <div class="field">
      <label for="${prefix}_phone">Phone</label>
      <input id="${prefix}_phone" name="phone" type="tel" required />
    </div>
    <div class="field">
      <label for="${prefix}_linkedin">LinkedIn URL</label>
      <input id="${prefix}_linkedin" name="linkedinUrl" type="url" />
    </div>
    <div class="field" data-knockout="true">
      <label for="${prefix}_work_auth">Are you legally authorized to work in the United States?</label>
      <select id="${prefix}_work_auth" name="workAuthorization" required>
        <option value="">Select...</option>
        <option value="Yes">Yes</option>
        <option value="No">No</option>
      </select>
    </div>
    <div class="field" data-knockout="true">
      <label>Will you now or in the future require visa sponsorship?</label>
      <div class="radio-group">
        <label><input type="radio" name="requiresSponsorship" value="No" required /> No</label>
        <label><input type="radio" name="requiresSponsorship" value="Yes" /> Yes</label>
      </div>
    </div>
    <div class="field">
      <label for="${prefix}_resume">Resume / CV Upload</label>
      <input id="${prefix}_resume" name="resume" type="file" accept=".pdf,.docx,.txt" required />
    </div>
  `;
}

function renderAtsPage(ats: string): string {
  switch (ats) {
    case 'greenhouse':
      return renderLayout(
        'Greenhouse Application — Northstar Fintech',
        `<div class="card">
          <h1>Senior Full Stack TypeScript Engineer — Northstar Fintech</h1>
          <form id="application_form" data-ats="greenhouse" action="/api/submit/greenhouse" method="POST" enctype="multipart/form-data">
            <div class="field">
              <label for="first_name">First Name</label>
              <input id="first_name" name="first_name" type="text" required />
            </div>
            <div class="field">
              <label for="last_name">Last Name</label>
              <input id="last_name" name="last_name" type="text" required />
            </div>
            <div class="field">
              <label for="email">Email</label>
              <input id="email" name="email" type="email" required />
            </div>
            <div class="field">
              <label for="phone">Phone</label>
              <input id="phone" name="phone" type="tel" required />
            </div>
            <div class="field">
              <label for="location">Location (City)</label>
              <input id="location" name="location" type="text" />
            </div>
            <div class="field">
              <label for="linkedin_url">LinkedIn Profile</label>
              <input id="linkedin_url" name="linkedin_url" type="url" />
            </div>
            <div class="field" data-knockout="true">
              <label for="work_authorization">Work Authorization</label>
              <select id="work_authorization" name="workAuthorization" required>
                <option value="">Select...</option>
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            </div>
            <div class="field" data-knockout="true">
              <label>Require Visa Sponsorship?</label>
              <div class="radio-group">
                <label><input type="radio" name="requiresSponsorship" value="No" required /> No</label>
                <label><input type="radio" name="requiresSponsorship" value="Yes" /> Yes</label>
              </div>
            </div>
            <div class="field">
              <label for="resume">Resume</label>
              <input id="resume" name="resume" type="file" accept=".pdf,.docx,.txt" required />
            </div>
            <button id="submit_app" type="submit">Submit Application</button>
          </form>
        </div>`,
      );

    case 'lever':
      return renderLayout(
        'Lever Application — Atlas Workflows',
        `<div class="card">
          <h1>Full Stack Product Engineer — Atlas Workflows</h1>
          <form class="application-form" data-ats="lever" action="/api/submit/lever" method="POST" enctype="multipart/form-data">
            <div class="field">
              <label for="lever_name">Full Name</label>
              <input id="lever_name" name="name" type="text" required />
            </div>
            <div class="field">
              <label for="lever_email">Email</label>
              <input id="lever_email" name="email" type="email" required />
            </div>
            <div class="field">
              <label for="lever_phone">Phone</label>
              <input id="lever_phone" name="phone" type="tel" required />
            </div>
            <div class="field">
              <label for="lever_org">Current Company</label>
              <input id="lever_org" name="org" type="text" />
            </div>
            <div class="field">
              <label for="lever_linkedin">LinkedIn URL</label>
              <input id="lever_linkedin" name="urls[LinkedIn]" type="url" />
            </div>
            <div class="field">
              <label for="lever_github">GitHub URL</label>
              <input id="lever_github" name="urls[GitHub]" type="url" />
            </div>
            <div class="field" data-knockout="true">
              <label for="lever_work_auth">Authorized to work in the US?</label>
              <select id="lever_work_auth" name="workAuthorization" required>
                <option value="">Select...</option>
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            </div>
            <div class="field" data-knockout="true">
              <label>Will you require sponsorship?</label>
              <div class="radio-group">
                <label><input type="radio" name="requiresSponsorship" value="No" required /> No</label>
                <label><input type="radio" name="requiresSponsorship" value="Yes" /> Yes</label>
              </div>
            </div>
            <div class="field">
              <label for="lever_resume">Resume/CV</label>
              <input id="lever_resume" name="resume" type="file" accept=".pdf,.docx,.txt" required />
            </div>
            <button class="postings-btn" type="submit">Submit application</button>
          </form>
        </div>`,
      );

    case 'workday':
      return renderLayout(
        'Workday Multi-Step Application — DataForge',
        `<div class="card" data-ats="workday">
          <h1>Backend Platform Engineer — DataForge</h1>
          <form id="workday-form" data-ats="workday" action="/api/submit/workday" method="POST" enctype="multipart/form-data">
            <div id="wd-step-1" data-automation-id="step-1">
              <div class="step-badge">Step 1 of 3: My Information</div>
              <div class="field">
                <label for="wd_first_name">First Name</label>
                <input id="wd_first_name" name="firstName" data-automation-id="legalNameSection_firstName" type="text" required />
              </div>
              <div class="field">
                <label for="wd_last_name">Last Name</label>
                <input id="wd_last_name" name="lastName" data-automation-id="legalNameSection_lastName" type="text" required />
              </div>
              <div class="field">
                <label for="wd_email">Email Address</label>
                <input id="wd_email" name="email" data-automation-id="email" type="email" required />
              </div>
              <div class="field">
                <label for="wd_phone">Phone Number</label>
                <input id="wd_phone" name="phone" data-automation-id="phone" type="tel" required />
              </div>
              <div class="field">
                <label for="wd_city">City</label>
                <input id="wd_city" name="city" data-automation-id="addressSection_city" type="text" />
              </div>
              <button id="wd-next-1" type="button" data-automation-id="bottom-navigation-next-button">Next</button>
            </div>

            <div id="wd-step-2" data-automation-id="step-2" class="hidden">
              <div class="step-badge">Step 2 of 3: My Experience & Resume</div>
              <div class="field">
                <label for="wd_years">Years of Experience</label>
                <input id="wd_years" name="yearsOfExperience" data-automation-id="yearsOfExperience" type="number" />
              </div>
              <div class="field">
                <label for="wd_resume">Upload Resume</label>
                <input id="wd_resume" name="resume" data-automation-id="file-upload-input-ref" type="file" accept=".pdf,.docx,.txt" />
              </div>
              <button id="wd-next-2" type="button" data-automation-id="bottom-navigation-next-button">Continue</button>
            </div>

            <div id="wd-step-3" data-automation-id="step-3" class="hidden">
              <div class="step-badge">Step 3 of 3: Application Questions</div>
              <div class="field" data-knockout="true">
                <label for="wd_work_auth">Are you legally authorized to work?</label>
                <select id="wd_work_auth" name="workAuthorization" data-automation-id="workAuthorization">
                  <option value="">Select...</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </div>
              <div class="field" data-knockout="true">
                <label>Do you require visa sponsorship?</label>
                <div class="radio-group">
                  <label><input type="radio" name="requiresSponsorship" value="No" /> No</label>
                  <label><input type="radio" name="requiresSponsorship" value="Yes" /> Yes</label>
                </div>
              </div>
              <div class="field" data-knockout="true">
                <label for="wd_relocate">Are you willing to relocate?</label>
                <select id="wd_relocate" name="willingToRelocate" data-automation-id="willingToRelocate">
                  <option value="">Select...</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </div>
              <button id="wd-submit" type="submit" data-automation-id="bottom-navigation-submit-button">Submit</button>
            </div>
          </form>
        </div>
        <script>
          const s1 = document.getElementById('wd-step-1');
          const s2 = document.getElementById('wd-step-2');
          const s3 = document.getElementById('wd-step-3');
          document.getElementById('wd-next-1').addEventListener('click', () => {
            s1.classList.add('hidden');
            s2.classList.remove('hidden');
            document.getElementById('wd_resume').required = true;
          });
          document.getElementById('wd-next-2').addEventListener('click', () => {
            s2.classList.add('hidden');
            s3.classList.remove('hidden');
            document.getElementById('wd_work_auth').required = true;
          });
        </script>`,
      );

    case 'ashby':
      return renderLayout(
        'Ashby Application — SignalWave Analytics',
        `<div class="card">
          <h1>Full Stack Engineer — SignalWave Analytics</h1>
          <form class="ashby-application-form" data-ats="ashby" action="/api/submit/ashby" method="POST" enctype="multipart/form-data">
            <div class="field">
              <label for="ashby_name">Full Name</label>
              <input id="ashby_name" name="_systemfield_name" type="text" required />
            </div>
            <div class="field">
              <label for="ashby_email">Email</label>
              <input id="ashby_email" name="_systemfield_email" type="email" required />
            </div>
            <div class="field">
              <label for="ashby_phone">Phone</label>
              <input id="ashby_phone" name="phone" type="tel" required />
            </div>
            <div class="field">
              <label for="ashby_linkedin">LinkedIn</label>
              <input id="ashby_linkedin" name="linkedinUrl" type="url" />
            </div>
            <div class="field" data-knockout="true">
              <label for="ashby_work_auth">Work Authorization</label>
              <select id="ashby_work_auth" name="workAuthorization" required>
                <option value="">Select...</option>
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            </div>
            <div class="field" data-knockout="true">
              <label>Requires Sponsorship?</label>
              <div class="radio-group">
                <label><input type="radio" name="requiresSponsorship" value="No" required /> No</label>
                <label><input type="radio" name="requiresSponsorship" value="Yes" /> Yes</label>
              </div>
            </div>
            <div class="field">
              <label for="ashby_resume">Resume</label>
              <input id="ashby_resume" name="resume" type="file" accept=".pdf,.docx,.txt" required />
            </div>
            <button type="submit">Submit Application</button>
          </form>
        </div>`,
      );

    case 'icims':
      return renderLayout(
        'iCIMS Application — Looma AI',
        `<div id="icims_content_wrapper" class="card" data-ats="icims">
          <h1>Frontend Product Engineer — Looma AI</h1>
          <form id="icims_form" data-ats="icims" action="/api/submit/icims" method="POST" enctype="multipart/form-data">
            ${renderStandardFields('icims')}
            <button type="submit">Submit</button>
          </form>
        </div>`,
      );

    case 'greenhouse-multiform':
      return renderLayout(
        'Greenhouse Multi-Form — Northstar Fintech',
        `<header>
          <form role="search" action="/search" method="GET">
            <label for="header-search">Search Careers</label>
            <input id="header-search" name="q" type="text" placeholder="Search jobs..." />
            <button type="submit">Search</button>
          </form>
        </header>
        <div class="card">
          <h1>Senior Full Stack TypeScript Engineer — Northstar Fintech</h1>
          <form id="application_form" data-ats="greenhouse" action="/api/submit/greenhouse-multiform" method="POST" enctype="multipart/form-data">
            <div class="field">
              <label for="gm_first_name">First Name</label>
              <input id="gm_first_name" name="first_name" type="text" required />
            </div>
            <div class="field">
              <label for="gm_last_name">Last Name</label>
              <input id="gm_last_name" name="last_name" type="text" required />
            </div>
            <div class="field">
              <label for="gm_email">Email</label>
              <input id="gm_email" name="email" type="email" required />
            </div>
            <div class="field">
              <label for="gm_phone">Phone</label>
              <input id="gm_phone" name="phone" type="tel" required />
            </div>
            <div class="form-group">
              <label>Are you legally authorized to work in the US?</label>
              <div class="radio-group">
                <label><input type="radio" name="workAuthorization" value="Yes" required /><span>Yes</span></label>
                <label><input type="radio" name="workAuthorization" value="No" /><span>No</span></label>
              </div>
            </div>
            <div class="field">
              <label for="gm_resume">Resume</label>
              <input id="gm_resume" name="resume" type="file" accept=".pdf,.docx,.txt" required />
            </div>
            <button id="submit_app" type="submit">Submit Application</button>
          </form>
        </div>`,
      );

    case 'workday-spinner':
      return renderLayout(
        'Workday Spinner Wizard — DataForge',
        `<div class="card" data-ats="workday">
          <h1>Backend Platform Engineer — DataForge</h1>
          <form id="workday-spinner-form" data-ats="workday" action="/api/submit/workday-spinner" method="POST" enctype="multipart/form-data">
            <div id="wd-step-1" data-automation-id="step-1">
              <div class="step-badge">Step 1 of 3: My Information</div>
              <div class="field">
                <label for="wds_first_name">First Name</label>
                <input id="wds_first_name" name="firstName" data-automation-id="legalNameSection_firstName" type="text" required />
              </div>
              <div class="field">
                <label for="wds_last_name">Last Name</label>
                <input id="wds_last_name" name="lastName" data-automation-id="legalNameSection_lastName" type="text" required />
              </div>
              <div class="field">
                <label for="wds_email">Email Address</label>
                <input id="wds_email" name="email" data-automation-id="email" type="email" required />
              </div>
              <div class="field">
                <label for="wds_phone">Phone Number</label>
                <input id="wds_phone" name="phone" data-automation-id="phone" type="tel" required />
              </div>
              <button id="wds-next-1" type="button" data-automation-id="bottom-navigation-next-button">Next</button>
            </div>

            <div id="wd-spinner" class="hidden" role="status">Loading next step...</div>
            <div id="wd-step-2-host"></div>

            <div id="wd-step-3" data-automation-id="step-3" class="hidden">
              <div class="step-badge">Step 3 of 3: Application Questions</div>
              <div class="field" data-knockout="true">
                <label for="wds_work_auth">Are you legally authorized to work?</label>
                <select id="wds_work_auth" name="workAuthorization" data-automation-id="workAuthorization">
                  <option value="">Select...</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </div>
              <div class="field" data-knockout="true">
                <label>Do you require visa sponsorship?</label>
                <div class="radio-group">
                  <label><input type="radio" name="requiresSponsorship" value="No" /> No</label>
                  <label><input type="radio" name="requiresSponsorship" value="Yes" /> Yes</label>
                </div>
              </div>
              <button id="wds-submit" type="submit" data-automation-id="bottom-navigation-submit-button">Submit</button>
            </div>
          </form>
        </div>
        <script>
          const s1 = document.getElementById('wd-step-1');
          const spinner = document.getElementById('wd-spinner');
          const host = document.getElementById('wd-step-2-host');
          const s3 = document.getElementById('wd-step-3');
          document.getElementById('wds-next-1').addEventListener('click', () => {
            s1.classList.add('hidden');
            spinner.classList.remove('hidden');
            setTimeout(() => {
              spinner.classList.add('hidden');
              host.innerHTML = '<div id="wd-step-2" data-automation-id="step-2">'
                + '<div class="step-badge">Step 2 of 3: Resume</div>'
                + '<div class="field"><label for="wds_resume">Upload Resume</label>'
                + '<input id="wds_resume" name="resume" data-automation-id="file-upload-input-ref" type="file" accept=".pdf,.docx,.txt" required /></div>'
                + '<button id="wds-next-2" type="button" data-automation-id="bottom-navigation-next-button">Continue</button>'
                + '</div>';
              document.getElementById('wds-next-2').addEventListener('click', () => {
                document.getElementById('wd-step-2').classList.add('hidden');
                s3.classList.remove('hidden');
                document.getElementById('wds_work_auth').required = true;
              });
            }, 300);
          });
        </script>`,
      );

    case 'invalid-required':
      return renderLayout(
        'Strict Validation Portal',
        `<div class="card">
          <h1>Verification Portal</h1>
          <form id="invalid-required-form" data-ats="generic" action="/api/submit/invalid-required" method="POST" enctype="multipart/form-data">
            <div class="field">
              <label for="inv_fullname">Full Name</label>
              <input id="inv_fullname" name="fullName" type="text" required />
            </div>
            <div class="field">
              <label for="inv_email">Email</label>
              <input id="inv_email" name="email" type="email" required />
            </div>
            <div class="field">
              <label for="inv_code">6-Digit Numeric Verification Code</label>
              <input id="inv_code" name="securityCode" type="text" required pattern="[0-9]{6}" title="Must be a 6-digit numeric code" />
            </div>
            <div class="field">
              <label for="inv_resume">Resume</label>
              <input id="inv_resume" name="resume" type="file" accept=".pdf,.docx,.txt" required />
            </div>
            <button type="submit">Submit Application</button>
          </form>
        </div>`,
      );

    case 'login-gated':
      return renderLayout(
        'Protected Portal Application — BeaconLabs',
        `<div class="card">
          <h1>Senior Full Stack Engineer — Protected Portal</h1>
          <p data-testid="authenticated-portal-badge">Authenticated Portal Session Active</p>
          <form id="portal-apply-form" data-ats="generic" action="/api/submit/login-gated" method="POST" enctype="multipart/form-data">
            ${renderStandardFields('portal')}
            <button type="submit">Submit Protected Application</button>
          </form>
        </div>`,
      );

    default:
      return renderLayout(
        'Generic Web Application',
        `<div class="card">
          <h1>Software Engineer — Generic Portal</h1>
          <form id="generic-form" data-ats="generic" action="/api/submit/generic" method="POST" enctype="multipart/form-data">
            <div class="field">
              <label for="gen_fullname">Full Name</label>
              <input id="gen_fullname" name="fullName" type="text" required />
            </div>
            ${renderStandardFields('gen')}
            <button type="submit">Apply Now</button>
          </form>
        </div>`,
      );
  }
}

export async function startMockJobPortal(
  options: MockJobPortalOptions = {},
): Promise<MockJobPortalServer> {
  const expectedUsername = options.username ?? 'demo_applicant';
  const expectedPassword = options.password ?? 'demo_password_123';
  const sessions = new Set<string>();
  const submissions: RecordedSubmission[] = [];
  let loginPageHits = 0;
  let loginAttempts = 0;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const method = req.method || 'GET';

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(chunks);

    if (method === 'GET' && pathname === '/api/submissions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, count: submissions.length, submissions }));
      return;
    }

    if (method === 'POST' && pathname === '/api/submissions/reset') {
      submissions.length = 0;
      if (reqUrl.searchParams.get('sessions') === '1') {
        sessions.clear();
        loginPageHits = 0;
        loginAttempts = 0;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (method === 'GET' && pathname === '/api/portal-stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          loginPageHits,
          loginAttempts,
          activeSessions: sessions.size,
        }),
      );
      return;
    }

    if (method === 'GET' && pathname === '/login') {
      loginPageHits += 1;
      const nextPath = reqUrl.searchParams.get('next') || '/login-gated-apply';
      const errorFlag = reqUrl.searchParams.get('error') === '1';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderLayout(
          'Portal Sign In',
          `<div class="card">
            <h1>Applicant Portal Sign In</h1>
            ${errorFlag ? '<p class="error">Invalid username or password</p>' : ''}
            <form id="portal-login-form" action="/login" method="POST">
              <input type="hidden" name="next" value="${escapeHtml(nextPath)}" />
              <div class="field">
                <label for="username">Username</label>
                <input id="username" name="username" type="text" required />
              </div>
              <div class="field">
                <label for="password">Password</label>
                <input id="password" name="password" type="password" required />
              </div>
              <button type="submit">Sign In</button>
            </form>
          </div>`,
        ),
      );
      return;
    }

    if (method === 'POST' && pathname === '/login') {
      loginAttempts += 1;
      const params = new URLSearchParams(rawBody.toString('utf8'));
      const username = params.get('username') ?? '';
      const password = params.get('password') ?? '';
      const nextPath = params.get('next') || '/login-gated-apply';

      if (username === expectedUsername && password === expectedPassword) {
        const token = crypto.randomBytes(16).toString('hex');
        sessions.add(token);
        res.writeHead(302, {
          'Set-Cookie': `session_id=${encodeURIComponent(token)}; HttpOnly; Path=/`,
          Location: nextPath,
        });
        res.end();
        return;
      }

      res.writeHead(302, {
        Location: `/login?error=1&next=${encodeURIComponent(nextPath)}`,
      });
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/login-gated-apply') {
      const cookies = parseCookies(req.headers.cookie);
      const sessionId = cookies.session_id;
      if (!sessionId || !sessions.has(sessionId)) {
        res.writeHead(302, {
          Location: '/login?next=/login-gated-apply',
        });
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderAtsPage('login-gated'));
      return;
    }

    if (method === 'GET' && pathname.startsWith('/ats/')) {
      const ats = pathname.slice('/ats/'.length);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderAtsPage(ats));
      return;
    }

    if (method === 'POST' && pathname.startsWith('/api/submit/')) {
      const ats = pathname.slice('/api/submit/'.length);
      const contentType = req.headers['content-type'] || '';
      let fields: Record<string, string | string[]> = {};
      let file: RecordedFileUpload | null = null;

      if (contentType.includes('multipart/form-data')) {
        const parsed = parseMultipartFormData(rawBody, contentType);
        fields = parsed.fields;
        file = parsed.file;
      } else if (contentType.includes('application/json')) {
        try {
          fields = JSON.parse(rawBody.toString('utf8')) as Record<string, string | string[]>;
        } catch {
          fields = {};
        }
      } else {
        const params = new URLSearchParams(rawBody.toString('utf8'));
        for (const [k, v] of params.entries()) {
          fields[k] = v;
        }
      }

      submissions.push({
        ats,
        receivedAt: new Date().toISOString(),
        fields,
        file,
      });

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderLayout(
          'Application Submitted',
          `<div class="card">
            <h1 data-testid="submission-confirmation">Application Submitted (${escapeHtml(ats)})</h1>
            <p>Thank you for applying. Your resume ${escapeHtml(file?.filename ?? 'none')} was received.</p>
          </div>`,
        ),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    port: addr.port,
    submissions,
    getStats: () => ({
      loginPageHits,
      loginAttempts,
      activeSessions: sessions.size,
    }),
    reset: (opts) => {
      submissions.length = 0;
      if (opts?.resetSessions) {
        sessions.clear();
        loginPageHits = 0;
        loginAttempts = 0;
      }
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
