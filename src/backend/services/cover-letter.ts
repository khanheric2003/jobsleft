import { Document, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import { HttpError } from '../../shared/constants.js';
import type { CoverLetterRecord, JobPosting, TailoredResume, UserProfile } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { JsonStore } from '../storage/json-store.js';
import { parseExportFormat } from './exporter.js';
import { isHostOllamaUrl, withHostLlmSlot } from './llm-queue.js';

function buildFallbackCoverLetter(
  profile: UserProfile,
  job: JobPosting,
  tailored?: TailoredResume,
): string {
  const name = profile.fullName || `${profile.firstName} ${profile.lastName}`.trim() || 'Applicant';
  const matched = job.match.matchedSkills.slice(0, 6).join(', ') || 'full-stack software engineering';
  const summary =
    tailored?.sections.summary ||
    `I bring hands-on experience across ${matched} and a track record of delivering reliable, user-focused software.`;
  const topExp = tailored?.sections.experience?.[0];
  const expLine = topExp
    ? `Most recently as ${topExp.role} at ${topExp.company}, ${topExp.bullets[0] || 'I delivered key engineering improvements.'}`
    : 'Across my recent roles and projects, I have delivered production software with measurable impact.';

  return [
    `Dear Hiring Manager at ${job.company},`,
    '',
    `I am excited to apply for the ${job.title} position at ${job.company}. ${summary}`,
    '',
    `${expLine} My background aligns closely with your focus on ${matched}, and I am eager to contribute to your team from day one.`,
    '',
    `Thank you for your time and consideration. I would welcome the opportunity to discuss how my skills and experience can support ${job.company}.`,
    '',
    'Sincerely,',
    name,
    [profile.email, profile.phone].filter(Boolean).join(' | '),
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}

export async function getCoverLetter(
  store: JsonStore,
  jobId: string,
): Promise<CoverLetterRecord | null> {
  const data = await store.read();
  return data.coverLetters?.[jobId] ?? null;
}

export async function saveCoverLetter(
  store: JsonStore,
  jobId: string,
  content: string,
): Promise<CoverLetterRecord> {
  const data = await store.read();
  if (!data.jobs.some((j) => j.id === jobId)) {
    throw new HttpError(404, `Job ${jobId} not found`, 'JOB_NOT_FOUND');
  }
  return store.update((draft) => {
    if (!draft.coverLetters) {
      draft.coverLetters = {};
    }
    const record: CoverLetterRecord = {
      id: `cl_${jobId}`,
      jobId,
      content: content.trim(),
      updatedAt: new Date().toISOString(),
    };
    draft.coverLetters[jobId] = record;
    return record;
  });
}

export async function generateCoverLetter(
  store: JsonStore,
  config: AppConfig,
  jobId: string,
  customPrompt?: string,
): Promise<{ coverLetter: CoverLetterRecord; fallbackUsed: boolean; warning?: string }> {
  const data = await store.read();
  const job = data.jobs.find((j) => j.id === jobId);
  if (!job) {
    throw new HttpError(404, `Job ${jobId} not found`, 'JOB_NOT_FOUND');
  }

  const tailored = data.tailoredResumes[jobId];
  const baseUrl = (data.settings.ollamaBaseUrl || config.ollamaBaseUrl).replace(/\/+$/, '');
  const model = data.settings.ollamaModel || config.ollamaModel;
  const timeoutMs = data.settings.ollamaTimeoutMs || config.ollamaTimeoutMs;

  let content = '';
  let fallbackUsed = false;
  let warning: string | undefined;

  try {
    const prompt = [
      `Write a concise, professional, tailored cover letter (3 short paragraphs) for ${data.profile.fullName} applying to ${job.title} at ${job.company}.`,
      `Job description: ${job.description.slice(0, 1200)}`,
      `Matched skills: ${job.match.matchedSkills.join(', ')}`,
      `Candidate summary: ${tailored?.sections.summary || data.masterResume.summary}`,
      customPrompt ? `Additional user instructions: ${customPrompt}` : '',
      'Return only the plain-text cover letter without markdown code fences.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await withHostLlmSlot(isHostOllamaUrl(baseUrl), () =>
      fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            {
              role: 'system',
              content: 'You are an expert career coach who writes truthful, concise cover letters tailored to the job description.',
            },
            { role: 'user', content: prompt },
          ],
        }),
      }),
    );

    if (!res.ok) {
      throw new Error(`Ollama returned HTTP ${res.status}`);
    }

    const json = (await res.json()) as { message?: { content?: string }; response?: string };
    const text = (json.message?.content ?? json.response ?? '').trim();
    if (!text) {
      throw new Error('Ollama returned an empty response');
    }
    content = text;
  } catch (err) {
    fallbackUsed = true;
    warning = `Ollama unavailable (${err instanceof Error ? err.message : 'connection failed'}). Generated cover letter using local template fallback.`;
    content = buildFallbackCoverLetter(data.profile, job, tailored);
  }

  const coverLetter = await store.update((draft) => {
    if (!draft.coverLetters) {
      draft.coverLetters = {};
    }
    const record: CoverLetterRecord = {
      id: `cl_${jobId}`,
      jobId,
      content,
      fallbackUsed,
      updatedAt: new Date().toISOString(),
    };
    draft.coverLetters[jobId] = record;
    return record;
  });

  return { coverLetter, fallbackUsed, warning };
}

export async function exportCoverLetter(
  store: JsonStore,
  jobId: string,
  rawFormat?: string,
): Promise<{ filename: string; mimeType: string; buffer: Buffer }> {
  const format = parseExportFormat(rawFormat);
  const data = await store.read();
  const job = data.jobs.find((j) => j.id === jobId);
  if (!job) {
    throw new HttpError(404, `Job ${jobId} not found`, 'JOB_NOT_FOUND');
  }
  const record =
    data.coverLetters?.[jobId] ??
    ({
      id: `cl_${jobId}`,
      jobId,
      content: buildFallbackCoverLetter(data.profile, job, data.tailoredResumes[jobId]),
      updatedAt: new Date().toISOString(),
    } satisfies CoverLetterRecord);

  const safeSlug = `${job.company}-${job.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);

  if (format === 'txt') {
    return {
      filename: `cover-letter-${safeSlug}.txt`,
      mimeType: 'text/plain; charset=utf-8',
      buffer: Buffer.from(record.content, 'utf8'),
    };
  }

  if (format === 'docx') {
    const paragraphs = record.content.split(/\r?\n/).map(
      (line) =>
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: line, size: 22 })],
        }),
    );
    const doc = new Document({ sections: [{ children: paragraphs }] });
    const buffer = await Packer.toBuffer(doc);
    return {
      filename: `cover-letter-${safeSlug}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer,
    };
  }

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 56 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(11).text(record.content, { lineGap: 4 });
    doc.end();
  });

  return {
    filename: `cover-letter-${safeSlug}.pdf`,
    mimeType: 'application/pdf',
    buffer,
  };
}
