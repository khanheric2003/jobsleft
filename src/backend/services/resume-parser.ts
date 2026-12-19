import AdmZip from 'adm-zip';
import { PDFParse } from 'pdf-parse';
import type {
  EducationItem,
  ExperienceItem,
  ProjectItem,
  ResumeSections,
} from '../../shared/types.js';
import { withHostLlmSlot } from './llm-queue.js';
import { extractSkillsFromText } from './matcher.js';

export interface ParsedResumeContact {
  fullName?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
}

export interface ParsedResumeResult {
  sections: ResumeSections;
  contact: ParsedResumeContact;
  parsedBy: 'ollama' | 'deterministic';
}

export interface ResumeParserOllamaConfig {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  enabled?: boolean;
}

const DATE_RANGE_RE =
  /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\d{4})\s*[-–—to]+\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|Present|Current|\d{4})/i;

const SECTION_HEADING_RE =
  /^(?:(?:professional\s+)?(?:summary|profile|objective|about\s*me)|education(?:\s*&\s*training)?|(?:work\s+|professional\s+|relevant\s+)?experience|(?:technical\s+|personal\s+|selected\s+)?projects|(?:technical\s+)?skills(?:\s*&\s*tools)?|(?:publications?\s*(?:&|and)\s*certifications?|certifications?\s*(?:&|and)\s*publications?|certifications?|publications?|awards?|honors?))\s*:?$/i;

function extractPdfEmbeddedUrls(buffer: Buffer): string[] {
  // Scan raw PDF bytes for /URI (https://...) link annotations
  const latin = buffer.toString('latin1');
  const found = new Set<string>();
  const uriRe = /\/URI\s*\((https?:\/\/[^)\r\n]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = uriRe.exec(latin)) !== null) {
    const clean = m[1].replace(/\\([()\\])/g, '$1').trim();
    if (clean && !clean.includes('pdfkit.org')) {
      found.add(clean);
    }
  }
  return Array.from(found);
}

export function normalizeAndUnwrapResumeText(raw: string): string {
  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\u00A0/g, ' ')
    // Strip pdf-parse v2 page footer markers like "-- 1 of 1 --" or "Page 1 of 1"
    .replace(/^--\s*\d+\s+of\s+\d+\s*--$/gim, '')
    .replace(/^Page\s+\d+(?:\s+of\s+\d+)?$/gim, '');

  const rawLines = normalized.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
  const unwrapped: string[] = [];

  for (const line of rawLines) {
    if (!line) continue;

    const prev = unwrapped.length > 0 ? unwrapped[unwrapped.length - 1] : '';
    const isHeading = SECTION_HEADING_RE.test(line);
    const isBullet = /^[-•▪▸*●◦]\s+/.test(line);
    const hasDate = DATE_RANGE_RE.test(line);
    const isSkillCatLine = /^[A-Za-z0-9 &/+-]{2,26}:\s+\S/.test(line);
    const isLinkLine = /^(?:https?:\/\/|\[.+?\]\(https?:\/\/|Website link|Paper link|GitHub|LinkedIn|Portfolio)/i.test(
      line,
    );
    const prevIsBullet = /^[-•▪▸*●◦]\s+/.test(prev);

    // Join wrapped continuation lines back onto the previous bullet
    const looksLikeContinuation =
      prevIsBullet &&
      !isHeading &&
      !isBullet &&
      !hasDate &&
      !isSkillCatLine &&
      !isLinkLine &&
      // Either previous bullet didn't end cleanly with punctuation, OR this line starts lowercase / continuation phrase
      (!/[.!?]$/.test(prev) || /^[a-z0-9(]/.test(line) || line.length > 55);

    if (looksLikeContinuation) {
      unwrapped[unwrapped.length - 1] = `${prev} ${line}`;
    } else {
      unwrapped.push(line);
    }
  }

  return unwrapped.join('\n').trim();
}

export async function extractTextFromResumeBuffer(
  filename: string,
  buffer: Buffer,
): Promise<string> {
  const lower = filename.toLowerCase();

  if (lower.endsWith('.pdf')) {
    const parser = new PDFParse({ data: buffer });
    try {
      const res = await parser.getText();
      const cleaned = normalizeAndUnwrapResumeText(res.text || '');
      const embeddedUrls = extractPdfEmbeddedUrls(buffer);
      if (embeddedUrls.length > 0) {
        const missingUrls = embeddedUrls.filter((u) => !cleaned.includes(u));
        if (missingUrls.length > 0) {
          return `${cleaned}\n\n[Embedded PDF Links]\n${missingUrls.join('\n')}`;
        }
      }
      return cleaned;
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (lower.endsWith('.docx')) {
    const zip = new AdmZip(buffer);
    const entry = zip.getEntry('word/document.xml');
    if (!entry) return '';
    const xml = entry.getData().toString('utf8');
    const rawText = xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:tab\/>/g, '  ')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    return normalizeAndUnwrapResumeText(rawText);
  }

  return normalizeAndUnwrapResumeText(buffer.toString('utf8'));
}

function extractContactFromText(rawText: string): ParsedResumeContact {
  const contact: ParsedResumeContact = {};
  const lines = rawText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines[0] && lines[0].length <= 60 && !/@|http|\d{3}/i.test(lines[0])) {
    contact.fullName = lines[0];
  }
  const emailMatch = rawText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (emailMatch) contact.email = emailMatch[0];

  const phoneMatch = rawText.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
  if (phoneMatch) contact.phone = phoneMatch[0].trim();

  const liMatch = rawText.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+\/?/i);
  if (liMatch) contact.linkedinUrl = liMatch[0];

  const ghMatch = rawText.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_-]+\/?/i);
  if (ghMatch) contact.githubUrl = ghMatch[0];

  return contact;
}

export function parseResumeDeterministic(rawText: string): ParsedResumeResult {
  const cleanText = normalizeAndUnwrapResumeText(rawText);
  // Strip [Embedded PDF Links] footer from section parsing while keeping it for contact extraction
  const mainText = cleanText.replace(/\n*\[Embedded PDF Links\][\s\S]*$/i, '').trim();
  const lines = mainText.split('\n').map((l) => l.trim());
  const contact = extractContactFromText(cleanText);

  type BucketKey = 'header' | 'summary' | 'education' | 'experience' | 'projects' | 'skills' | 'certs';
  const buckets: Record<BucketKey, string[]> = {
    header: [],
    summary: [],
    education: [],
    experience: [],
    projects: [],
    skills: [],
    certs: [],
  };

  let current: BucketKey = 'header';
  const headingMap: Array<{ key: BucketKey; re: RegExp }> = [
    { key: 'summary', re: /^(?:professional\s+)?(?:summary|profile|objective|about\s*me)\s*:?$/i },
    { key: 'education', re: /^education(?:\s*&\s*training)?\s*:?$/i },
    { key: 'experience', re: /^(?:work\s+|professional\s+|relevant\s+)?experience\s*:?$/i },
    { key: 'projects', re: /^(?:technical\s+|personal\s+|selected\s+)?projects\s*:?$/i },
    { key: 'skills', re: /^(?:technical\s+)?skills(?:\s*&\s*tools)?\s*:?$/i },
    {
      key: 'certs',
      re: /^(?:publications?\s*(?:&|and)\s*certifications?|certifications?\s*(?:&|and)\s*publications?|certifications?|publications?|awards?|honors?)\s*:?$/i,
    },
  ];

  for (const line of lines) {
    if (!line) continue;
    const matched = headingMap.find((h) => h.re.test(line));
    if (matched) {
      current = matched.key;
      continue;
    }
    buckets[current].push(line);
  }

  // 1. Summary
  const summary = buckets.summary.join(' ').replace(/\s+/g, ' ').trim();

  // 2. Skills (split category prefixes like "Languages: Python, C++" into clean tokens)
  const skillTokens: string[] = [];
  for (const line of buckets.skills) {
    const stripped = line.replace(/^[A-Za-z0-9 &/+-]{2,28}:\s*/, '');
    for (const part of stripped.split(/[,|•·]/)) {
      const s = part.replace(/^[-•▪▸*●◦]\s*/, '').trim();
      if (s && s.length <= 45) skillTokens.push(s);
    }
  }
  const skills =
    skillTokens.length > 0
      ? Array.from(new Set(skillTokens))
      : extractSkillsFromText(cleanText);

  // 3. Experience
  const experience: ExperienceItem[] = [];
  let curExp: ExperienceItem | null = null;
  for (const line of buckets.experience) {
    const isBullet = /^[-•▪▸*●◦]\s+/.test(line);
    const dateMatch = !isBullet ? line.match(DATE_RANGE_RE) : null;
    if (isBullet) {
      if (curExp) {
        curExp.bullets.push(line.replace(/^[-•▪▸*●◦]\s+/, '').trim());
      }
    } else if (dateMatch || (!curExp && line.length < 110)) {
      const textNoDate = dateMatch
        ? line.replace(dateMatch[0], '').replace(/\(\s*\)/g, '').replace(/[|•·-]\s*$/, '').trim()
        : line;
      const parts = textNoDate.split(/\s*[|—–]\s*|\s+at\s+/i).map((p) => p.trim()).filter(Boolean);
      const company = parts[0] || textNoDate || 'Company';
      const role = parts[1] || '';
      curExp = {
        id: `exp_${experience.length + 1}`,
        company,
        role: role || 'Software Engineer',
        startDate: dateMatch?.[1]?.trim() ?? '',
        endDate: dateMatch?.[2]?.trim() ?? '',
        bullets: [],
      };
      experience.push(curExp);
    } else if (
      curExp &&
      curExp.bullets.length === 0 &&
      curExp.role === 'Software Engineer' &&
      line.length < 85 &&
      !/^(?:Website link|Paper link)$/i.test(line)
    ) {
      curExp.role = line;
    } else if (curExp && line.length > 35) {
      curExp.bullets.push(line);
    }
  }

  // 4. Projects
  const projects: ProjectItem[] = [];
  let activeProj: { item: ProjectItem; lines: string[] } | null = null;
  for (const line of buckets.projects) {
    const isBullet = /^[-•▪▸*●◦]\s+/.test(line);
    const dateMatch = !isBullet ? line.match(DATE_RANGE_RE) : null;
    if (isBullet) {
      if (activeProj) activeProj.lines.push(line.replace(/^[-•▪▸*●◦]\s+/, '').trim());
    } else if (
      dateMatch ||
      !activeProj ||
      (activeProj.lines.length > 0 && line.length < 95 && !line.endsWith('.'))
    ) {
      if (activeProj) {
        activeProj.item.description = activeProj.lines.join('\n');
        if (activeProj.item.technologies.length === 0) {
          activeProj.item.technologies = extractSkillsFromText(activeProj.item.description).slice(0, 6);
        }
        projects.push(activeProj.item);
      }
      const textNoDate = dateMatch
        ? line.replace(dateMatch[0], '').replace(/\(\s*\)/g, '').replace(/[|•·-]\s*$/, '').trim()
        : line;
      const parts = textNoDate.split(/\s*[|]\s*/).map((p) => p.trim()).filter(Boolean);
      activeProj = {
        item: {
          id: `proj_${projects.length + 1}`,
          name: parts[0] || textNoDate || 'Project',
          description: '',
          technologies: extractSkillsFromText(textNoDate).slice(0, 6),
          ...(dateMatch?.[1] ? { startDate: dateMatch[1].trim() } : {}),
          ...(dateMatch?.[2] ? { endDate: dateMatch[2].trim() } : {}),
        },
        lines: [],
      };
    } else if (activeProj) {
      activeProj.lines.push(line);
    }
  }
  if (activeProj) {
    activeProj.item.description = activeProj.lines.join('\n');
    if (activeProj.item.technologies.length === 0) {
      activeProj.item.technologies = extractSkillsFromText(activeProj.item.description).slice(0, 6);
    }
    projects.push(activeProj.item);
  }

  // 5. Education
  const education: EducationItem[] = [];
  if (buckets.education.length > 0) {
    const joinedEdu = buckets.education.join(' · ');
    const dateMatch = joinedEdu.match(DATE_RANGE_RE);
    const gpaMatch = joinedEdu.match(/GPA\s*[:\-]?\s*([0-9.]+(?:\s*\/\s*[0-9.]+)?)/i);
    const instLine = buckets.education[0].replace(DATE_RANGE_RE, '').trim();
    const degLine = buckets.education[1]?.replace(DATE_RANGE_RE, '').trim() || 'Bachelor of Science';
    education.push({
      id: 'edu_1',
      institution: instLine || 'University',
      degree: degLine,
      graduationDate: dateMatch?.[2]?.trim() || '',
      ...(gpaMatch?.[1] ? { gpa: gpaMatch[1].trim() } : {}),
    });
  }

  // 6. Certifications & Publications
  const certifications = buckets.certs
    .map((l) => l.replace(/^[-•▪▸*●◦]\s+/, '').trim())
    .filter(Boolean);

  return {
    sections: {
      summary,
      skills,
      experience,
      projects,
      education,
      certifications,
    },
    contact,
    parsedBy: 'deterministic',
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function callOllamaJson(
  prompt: string,
  ollamaConfig: ResumeParserOllamaConfig,
): Promise<Record<string, unknown> | null> {
  const cleanBase = ollamaConfig.baseUrl.replace(/\/+$/, '');
  const isLocalHost = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(cleanBase);

  const response = await withHostLlmSlot(isLocalHost, () =>
    fetch(`${cleanBase}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaConfig.model,
        stream: false,
        format: 'json',
        options: {
          temperature: 0.05,
          num_predict: 4096,
          num_ctx: 8192,
        },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(Math.max(ollamaConfig.timeoutMs, 65000)),
    }),
  );

  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
  const payload = (await response.json()) as {
    message?: { content?: string };
    response?: string;
  };
  const content = payload.message?.content ?? payload.response ?? '';
  return extractJsonObject(content);
}

export async function parseResumeTextToSections(
  rawText: string,
  ollamaConfig: ResumeParserOllamaConfig,
): Promise<ParsedResumeResult> {
  const cleanedText = normalizeAndUnwrapResumeText(rawText);
  const deterministic = parseResumeDeterministic(cleanedText);
  if (!cleanedText.trim() || ollamaConfig.enabled === false) {
    return deterministic;
  }

  // Split into 2 focused, compact Ollama JSON calls so even smaller models (3B–14B) NEVER truncate mid-JSON!
  const headerSkillsPrompt = [
    'Extract ONLY contact info, summary, education, technical skills, and publications/certifications from the resume text below.',
    'Return ONLY valid JSON with exact keys: contact, summary, education, skills, certifications.',
    JSON.stringify({
      contact: {
        fullName: 'string',
        email: 'string',
        phone: 'string',
        linkedinUrl: 'string',
        githubUrl: 'string',
        portfolioUrl: 'string',
      },
      summary: 'string (exact summary from resume, do not rewrite)',
      education: [
        {
          id: 'edu_1',
          institution: 'string',
          degree: 'string',
          field: 'string',
          graduationDate: 'string',
          gpa: 'string',
        },
      ],
      skills: ['string (flatten ALL technical skills across all categories; preserve exact names like C/C++, React, PostgreSQL)'],
      certifications: ['string (each publication or certification on its own item)'],
    }),
    'Use any URLs listed under [Embedded PDF Links] to fill linkedinUrl, githubUrl, portfolioUrl accurately.',
    '',
    'RESUME TEXT:',
    cleanedText.slice(0, 9000),
  ].join('\n');

  const expProjPrompt = [
    'Extract ALL work experience entries and ALL project entries verbatim from the resume text below.',
    'NEVER drop any experience, project, bullet point, metric, date, location, or URL.',
    'Return ONLY valid JSON with exact keys: experience, projects.',
    JSON.stringify({
      experience: [
        {
          id: 'exp_1',
          company: 'string',
          role: 'string',
          location: 'string',
          startDate: 'string',
          endDate: 'string',
          url: 'string (optional, match from Embedded PDF Links if applicable)',
          urlLabel: 'string (optional, e.g. Website link or Paper link)',
          bullets: ['string (each bullet as a complete unwrapped sentence, preserving exact numbers/metrics)'],
        },
      ],
      projects: [
        {
          id: 'proj_1',
          name: 'string',
          organization: 'string (optional)',
          startDate: 'string',
          endDate: 'string',
          url: 'string (optional)',
          urlLabel: 'string (optional, e.g. GitHub)',
          technologies: ['string'],
          description: 'bullet 1\\nbullet 2 (separate each bullet point with \\n)',
        },
      ],
    }),
    '',
    'RESUME TEXT:',
    cleanedText.slice(0, 9000),
  ].join('\n');

  try {
    const [headObj, expObj] = await Promise.all([
      callOllamaJson(headerSkillsPrompt, ollamaConfig).catch(() => null),
      callOllamaJson(expProjPrompt, ollamaConfig).catch(() => null),
    ]);

    if (!headObj && !expObj) {
      return deterministic;
    }

    const expRaw = Array.isArray(expObj?.experience) ? expObj.experience : [];
    const experience: ExperienceItem[] = expRaw
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((e, i) => ({
        id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `exp_${i + 1}`,
        company: typeof e.company === 'string' && e.company.trim() ? e.company.trim() : 'Company',
        role: typeof e.role === 'string' && e.role.trim() ? e.role.trim() : 'Role',
        ...(typeof e.location === 'string' && e.location.trim() ? { location: e.location.trim() } : {}),
        startDate: typeof e.startDate === 'string' ? e.startDate.trim() : '',
        endDate: typeof e.endDate === 'string' ? e.endDate.trim() : '',
        ...(typeof e.url === 'string' && /^https?:\/\//i.test(e.url.trim()) ? { url: e.url.trim() } : {}),
        ...(typeof e.urlLabel === 'string' && e.urlLabel.trim() ? { urlLabel: e.urlLabel.trim() } : {}),
        bullets: Array.isArray(e.bullets)
          ? e.bullets.map((b) => String(b).replace(/^[-•▪▸*●◦]\s*/, '').trim()).filter(Boolean)
          : [],
      }));

    const projRaw = Array.isArray(expObj?.projects) ? expObj.projects : [];
    const projects: ProjectItem[] = projRaw
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .map((p, i) => ({
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `proj_${i + 1}`,
        name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : `Project ${i + 1}`,
        ...(typeof p.organization === 'string' && p.organization.trim()
          ? { organization: p.organization.trim() }
          : {}),
        description: Array.isArray(p.description)
          ? p.description.map((d) => String(d).replace(/^[-•▪▸*●◦]\s*/, '').trim()).filter(Boolean).join('\n')
          : typeof p.description === 'string'
            ? p.description.trim()
            : '',
        technologies: Array.isArray(p.technologies)
          ? p.technologies.map((t) => String(t).trim()).filter(Boolean)
          : [],
        ...(typeof p.startDate === 'string' && p.startDate.trim() ? { startDate: p.startDate.trim() } : {}),
        ...(typeof p.endDate === 'string' && p.endDate.trim() ? { endDate: p.endDate.trim() } : {}),
        ...(typeof p.url === 'string' && /^https?:\/\//i.test(p.url.trim()) ? { url: p.url.trim() } : {}),
        ...(typeof p.urlLabel === 'string' && p.urlLabel.trim() ? { urlLabel: p.urlLabel.trim() } : {}),
      }));

    const eduRaw = Array.isArray(headObj?.education) ? headObj.education : [];
    const education: EducationItem[] = eduRaw
      .filter((ed): ed is Record<string, unknown> => Boolean(ed && typeof ed === 'object'))
      .map((ed, i) => ({
        id: typeof ed.id === 'string' && ed.id.trim() ? ed.id.trim() : `edu_${i + 1}`,
        institution:
          typeof ed.institution === 'string' && ed.institution.trim()
            ? ed.institution.trim()
            : 'University',
        degree: typeof ed.degree === 'string' && ed.degree.trim() ? ed.degree.trim() : 'Degree',
        ...(typeof ed.field === 'string' && ed.field.trim() ? { field: ed.field.trim() } : {}),
        graduationDate: typeof ed.graduationDate === 'string' ? ed.graduationDate.trim() : '',
        ...(typeof ed.gpa === 'string' && ed.gpa.trim() ? { gpa: ed.gpa.trim() } : {}),
      }));

    const skills = Array.isArray(headObj?.skills)
      ? Array.from(new Set(headObj.skills.map((s) => String(s).trim()).filter(Boolean)))
      : deterministic.sections.skills;

    const certifications = Array.isArray(headObj?.certifications)
      ? headObj.certifications.map((c) => String(c).trim()).filter(Boolean)
      : deterministic.sections.certifications;

    const summary =
      typeof headObj?.summary === 'string' && headObj.summary.trim()
        ? headObj.summary.trim()
        : deterministic.sections.summary;

    const rawContact =
      headObj?.contact && typeof headObj.contact === 'object'
        ? (headObj.contact as Record<string, unknown>)
        : {};
    const contact: ParsedResumeContact = {
      fullName:
        (typeof rawContact.fullName === 'string' && rawContact.fullName.trim()) ||
        deterministic.contact.fullName,
      email:
        (typeof rawContact.email === 'string' && rawContact.email.trim()) ||
        deterministic.contact.email,
      phone:
        (typeof rawContact.phone === 'string' && rawContact.phone.trim()) ||
        deterministic.contact.phone,
      linkedinUrl:
        (typeof rawContact.linkedinUrl === 'string' && rawContact.linkedinUrl.trim()) ||
        deterministic.contact.linkedinUrl,
      githubUrl:
        (typeof rawContact.githubUrl === 'string' && rawContact.githubUrl.trim()) ||
        deterministic.contact.githubUrl,
      portfolioUrl:
        (typeof rawContact.portfolioUrl === 'string' && rawContact.portfolioUrl.trim()) ||
        deterministic.contact.portfolioUrl,
    };

    return {
      sections: {
        summary,
        skills: skills.length > 0 ? skills : deterministic.sections.skills,
        experience: experience.length > 0 ? experience : deterministic.sections.experience,
        projects: projects.length > 0 ? projects : deterministic.sections.projects,
        education: education.length > 0 ? education : deterministic.sections.education,
        certifications:
          certifications.length > 0 ? certifications : deterministic.sections.certifications,
      },
      contact,
      parsedBy: 'ollama',
    };
  } catch {
    return deterministic;
  }
}
