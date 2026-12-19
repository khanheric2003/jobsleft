import AdmZip from 'adm-zip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type TestServerHandle, startTestServer } from '../helpers/test-server.js';

describe('resume exporter', () => {
  let server: TestServerHandle;
  let jobId: string;

  beforeEach(async () => {
    server = await startTestServer();
    const res = await fetch(`${server.baseUrl}/api/jobs/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Full Stack Engineer',
        company: 'ExportTest Corp',
        url: 'https://example.com/jobs/export-1',
        description: 'TypeScript, React, Node.js, PostgreSQL',
      }),
    });
    const data = (await res.json()) as { ok: boolean; job: { id: string } };
    expect(res.status).toBe(201);
    jobId = data.job.id;
  });

  afterEach(async () => {
    await server.close();
  });

  it('exports v1 tailored resume as valid PDF, DOCX, and TXT before any manual edit', async () => {
    // Initialize v1 via context/GET tailored or directly via ?version=1 export
    const initRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}`);
    expect(initRes.status).toBe(200);

    // PDF export
    const pdfRes = await fetch(
      `${server.baseUrl}/api/resumes/tailored/${jobId}/export?format=pdf&version=1`,
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
    expect(pdfRes.headers.get('content-disposition')).toMatch(/attachment;\s*filename="[^"]+-v1\.pdf"/);
    const pdfBuffer = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuffer.length).toBeGreaterThan(500);

    // DOCX export
    const docxRes = await fetch(
      `${server.baseUrl}/api/resumes/tailored/${jobId}/export?format=docx&version=1`,
    );
    expect(docxRes.status).toBe(200);
    expect(docxRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(docxRes.headers.get('content-disposition')).toMatch(/attachment;\s*filename="[^"]+-v1\.docx"/);
    const docxBuffer = Buffer.from(await docxRes.arrayBuffer());
    const zip = new AdmZip(docxBuffer);
    const documentXml = zip.getEntry('word/document.xml')?.getData().toString('utf8') ?? '';
    expect(documentXml).toContain('Alex Jordan');
    expect(documentXml).toContain('CloudScale Systems');
    expect(documentXml).toContain('TypeScript');

    // TXT export
    const txtRes = await fetch(
      `${server.baseUrl}/api/resumes/tailored/${jobId}/export?format=txt&version=1`,
    );
    expect(txtRes.status).toBe(200);
    expect(txtRes.headers.get('content-type')).toContain('text/plain');
    expect(txtRes.headers.get('content-disposition')).toMatch(/attachment;\s*filename="[^"]+-v1\.txt"/);
    const txtBody = await txtRes.text();
    expect(txtBody).toContain('SUMMARY');
    expect(txtBody).toContain('SKILLS');
    expect(txtBody).toContain('EXPERIENCE');
    expect(txtBody).toContain('CloudScale Systems');
  });

  it('exports exact historical versions independently and rejects unsupported formats', async () => {
    await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}`);

    const updateRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        note: 'Add v2 custom summary',
        sections: {
          summary: 'UNIQUE_V2_EXPORT_SUMMARY targeting ExportTest Corp.',
        },
      }),
    });
    expect(updateRes.status).toBe(200);

    const v1Txt = await (
      await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}/export?format=txt&version=1`)
    ).text();
    const v2Txt = await (
      await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}/export?format=txt&version=2`)
    ).text();

    expect(v1Txt).not.toContain('UNIQUE_V2_EXPORT_SUMMARY');
    expect(v2Txt).toContain('UNIQUE_V2_EXPORT_SUMMARY');

    const badFormatRes = await fetch(
      `${server.baseUrl}/api/resumes/tailored/${jobId}/export?format=xml`,
    );
    expect(badFormatRes.status).toBe(400);
    const badJson = (await badFormatRes.json()) as { ok: boolean; error: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.error).toBeTruthy();
  });
});
