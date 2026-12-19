import type {
  CompetencyMatchItem,
  ExtractedJdRequirements,
  JobPosting,
  JobStructuredDetails,
  ResumeSections,
} from '../../shared/types.js';
import { isHostOllamaUrl, withHostLlmSlot } from './llm-queue.js';
import { extractSkillsFromText } from './matcher.js';

export interface JdAnalyzerOllamaConfig {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  enabled?: boolean;
}

const EXTENDED_TECH_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Snowflake', regex: /\bsnowflake\b/i },
  { label: 'dbt', regex: /\bdbt\b/i },
  { label: 'Apache Airflow', regex: /\b(?:apache\s+)?airflow\b/i },
  { label: 'Databricks', regex: /\bdatabricks\b/i },
  { label: 'Apache Spark', regex: /\b(?:apache\s+|py)?spark\b/i },
  { label: 'Power BI', regex: /\bpower\s*bi\b/i },
  { label: 'Tableau', regex: /\btableau\b/i },
  { label: 'Looker', regex: /\blooker\b/i },
  { label: 'BigQuery', regex: /\bbigquery\b/i },
  { label: 'Redshift', regex: /\bredshift\b/i },
  { label: 'DynamoDB', regex: /\bdynamodb\b/i },
  { label: 'Elasticsearch', regex: /\belasticsearch\b/i },
  { label: 'ServiceNow', regex: /\bservicenow\b/i },
  { label: 'Salesforce', regex: /\bsalesforce\b/i },
  { label: 'SAP', regex: /\bsap\b/i },
  { label: 'Curam', regex: /\bcuram\b/i },
  { label: 'Informatica', regex: /\binformatica(?:\s+cloud)?\b/i },
  { label: 'ETL/ELT', regex: /\betl(?:\/elt)?\b|\belt\b/i },
  { label: 'Spring Boot', regex: /\bspring\s*boot\b/i },
  { label: 'Django', regex: /\bdjango\b/i },
  { label: 'FastAPI', regex: /\bfastapi\b/i },
  { label: 'Flask', regex: /\bflask\b/i },
  { label: '.NET', regex: /(?:^|[^a-z0-9])\.net(?:\s*core|\s*\d+)?(?:$|[^a-z0-9])/i },
  { label: 'Flutter', regex: /\bflutter\b/i },
  { label: 'Swift', regex: /\bswift(?:ui)?\b/i },
  { label: 'Kotlin', regex: /\bkotlin\b/i },
  { label: 'Angular', regex: /\bangular\b/i },
  { label: 'Svelte', regex: /\bsvelte\b/i },
  { label: 'gRPC', regex: /\bgrpc\b/i },
  { label: 'WebSockets', regex: /\bwebsockets?\b/i },
  { label: 'OAuth', regex: /\boauth(?:\s*2(?:\.0)?)?\b/i },
  { label: 'JWT', regex: /\bjwt\b/i },
  { label: 'RabbitMQ', regex: /\brabbitmq\b/i },
  { label: 'PyTorch', regex: /\bpytorch\b/i },
  { label: 'TensorFlow', regex: /\btensorflow\b/i },
  { label: 'scikit-learn', regex: /\bscikit-?learn\b/i },
  { label: 'LangChain', regex: /\blangchain\b/i },
  { label: 'RAG', regex: /\b(?:rag|retrieval[- ]augmented generation)\b/i },
  { label: 'NLP', regex: /\b(?:nlp|natural language processing)\b/i },
  { label: 'Hugging Face', regex: /\bhugging\s*face\b/i },
  { label: 'NumPy', regex: /\bnumpy\b/i },
  { label: 'Pandas', regex: /\bpandas\b/i },
  { label: 'Prometheus', regex: /\bprometheus\b/i },
  { label: 'Grafana', regex: /\bgrafana\b/i },
  { label: 'Datadog', regex: /\bdatadog\b/i },
  { label: 'Ansible', regex: /\bansible\b/i },
  { label: 'Jenkins', regex: /\bjenkins\b/i },
  { label: 'GitLab CI', regex: /\bgitlab(?:\s*ci)?\b/i },
  { label: 'GitHub Actions', regex: /\bgithub\s+actions\b/i },
  { label: 'Azure DevOps', regex: /\bazure\s+devops\b/i },
  { label: 'Firebase', regex: /\bfirebase\b/i },
  { label: 'Supabase', regex: /\bsupabase\b/i },
  { label: 'Neo4j', regex: /\bneo4j\b/i },
  { label: 'Figma', regex: /\bfigma\b/i },
  { label: 'UX/UI Design', regex: /\b(?:ux\/ui|ui\/ux)\b/i },
  { label: 'Quality Assurance', regex: /\b(?:quality assurance|qa testing|automated testing)\b/i },
  { label: 'Data Analysis', regex: /\bdata\s+analys(?:is|tics)\b/i },
  { label: 'Predictive Modeling', regex: /\bpredictive\s+model(?:ing|ling)\b/i },
  { label: 'Forecasting', regex: /\bforecasting\b/i },
  { label: 'Statistics', regex: /\bstatistics?\b/i },
  { label: 'System Design', regex: /\bsystem\s+design\b/i },
  { label: 'Distributed Systems', regex: /\bdistributed\s+systems?\b/i },
];

function dedupePreserveCase(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.replace(/\s+/g, ' ').trim();
    if (!trimmed || trimmed.length < 2 || trimmed.length > 48) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function extractExtendedTech(text: string): string[] {
  const found: string[] = [];
  for (const item of EXTENDED_TECH_PATTERNS) {
    if (item.regex.test(text)) {
      found.push(item.label);
    }
  }
  return found;
}

export function extractYearsRequired(text: string): number | null {
  const matches = Array.from(
    text.matchAll(/\b(\d{1,2})\s*(?:\+|to|-|–)?\s*(?:\d{1,2})?\s+years?\s+(?:of\s+)?(?:experience|relevant|professional|hands-on|industry|work|software|engineering|data)/gi),
  );
  if (matches.length > 0) {
    const nums = matches
      .map((m) => Number.parseInt(m[1], 10))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 15);
    if (nums.length > 0) return Math.min(...nums);
  }
  if (/\b(?:no\s+professional\s+experience\s+required|0\+?\s*years?)\b/i.test(text)) {
    return 0;
  }
  return null;
}

export function inferSeniorityLevel(
  title: string,
  description: string,
  yearsRequired: number | null,
): ExtractedJdRequirements['seniorityLevel'] {
  const combined = `${title} ${description.slice(0, 600)}`;
  if (/\b(?:intern|internship|co-?op)\b/i.test(title)) return 'intern';
  if (/\b(?:new\s+grad|graduate|entry[- ]level)\b/i.test(combined)) return 'new-grad';
  if (/\b(?:staff|principal|distinguished)\b/i.test(title)) return 'staff';
  if (/\b(?:senior|sr\.?|lead)\b/i.test(title)) return 'senior';
  if (/\b(?:junior|jr\.?|associate|engineer\s*i\b|level\s*1)\b/i.test(title)) return 'junior';
  if (yearsRequired !== null) {
    if (yearsRequired <= 1) return 'new-grad';
    if (yearsRequired <= 2) return 'junior';
    if (yearsRequired <= 4) return 'mid';
    return 'senior';
  }
  return 'unknown';
}

export function inferEducationRequirement(
  text: string,
): ExtractedJdRequirements['educationRequirement'] {
  if (/\b(?:ph\.?d|doctorate)\b/i.test(text) && !/\b(?:bachelor|b\.?s\.?)\b/i.test(text)) {
    return 'phd';
  }
  if (/\b(?:master(?:'?s)?|m\.?s\.?|m\.?sc)\b/i.test(text) && !/\b(?:bachelor|b\.?s\.?|b\.?sc)\b/i.test(text)) {
    return 'masters';
  }
  if (/\b(?:bachelor(?:'?s)?|b\.?s\.?\b|b\.?sc\b|undergraduate\s+degree|university\s+degree|degree\s+in\s+computer\s+science)\b/i.test(text)) {
    return 'bachelors';
  }
  return 'unknown';
}

export function extractJdRequirementsHeuristic(
  job: Pick<JobPosting, 'title' | 'description' | 'requiredSkills' | 'preferredSkills' | 'structuredDetails'>,
): ExtractedJdRequirements {
  const title = job.title || '';
  const desc = job.description || '';
  const sd = job.structuredDetails;

  const prefSplit = desc.split(/\b(?:preferred\s+qualifications?|nice\s+to\s+have|bonus\s+points?|preferred\s+skills?|good\s+to\s+have)\b/i);
  const reqText = [
    title,
    prefSplit[0] ?? desc,
    ...(sd?.qualificationsRequired ?? []),
    ...(sd?.responsibilities ?? []),
  ].join('\n');
  const prefText = [
    prefSplit.slice(1).join('\n'),
    ...(sd?.qualificationsPreferred ?? []),
  ].join('\n');

  const reqDetected = dedupePreserveCase([
    ...(job.requiredSkills ?? []),
    ...(sd?.matchedSkillTags ?? []),
    ...(sd?.missingSkillTags ?? []),
    ...extractExtendedTech(reqText),
    ...extractSkillsFromText(reqText),
  ]);

  const reqLower = new Set(reqDetected.map((s) => s.toLowerCase()));
  const prefDetected = dedupePreserveCase([
    ...(job.preferredSkills ?? []),
    ...extractExtendedTech(prefText),
    ...extractSkillsFromText(prefText),
  ]).filter((s) => !reqLower.has(s.toLowerCase()));

  const allText = `${title}\n${desc}\n${(sd?.qualificationsRequired ?? []).join('\n')}\n${(sd?.qualificationsPreferred ?? []).join('\n')}`;
  const yearsRequired = extractYearsRequired(allText);
  const seniorityLevel = inferSeniorityLevel(title, allText, yearsRequired);
  const educationRequirement = inferEducationRequirement(allText);

  const domainKeywords = dedupePreserveCase([
    ...(sd?.tags ?? []),
    ...extractExtendedTech(allText),
  ]).slice(0, 12);

  return {
    requiredSkills: reqDetected.slice(0, 20),
    preferredSkills: prefDetected.slice(0, 14),
    domainKeywords,
    yearsRequired,
    seniorityLevel,
    educationRequirement,
    analyzedBy: 'heuristic',
    analyzedAt: new Date().toISOString(),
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

export function cleanRawJobDescription(raw: string): string {
  if (!raw) return '';
  const cutoffPatterns = [
    /\n…\s*more\b/i,
    /\nJob search faster with Premium\b/i,
    /\nReactivate Premium\b/i,
    /\nAbout the company\b/i,
    /\nMore jobs\b/i,
    /\nSet alert for similar jobs\b/i,
    /\nSee how you compare\b/i,
    /\nPeople you can reach out to\b/i,
  ];
  let cleaned = raw.replace(/\r\n/g, '\n');
  for (const pat of cutoffPatterns) {
    const match = cleaned.match(pat);
    if (match && match.index !== undefined && match.index > 150) {
      cleaned = cleaned.slice(0, match.index);
    }
  }
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

export function parseStructuredJobDescription(rawDescription: string): Partial<JobStructuredDetails> {
  const cleaned = cleanRawJobDescription(rawDescription);
  if (!cleaned) return {};

  const lines = cleaned
    .split('\n')
    .map((l) => l.replace(/^[•\-*▪▸–]\s*/, '').trim())
    .filter(Boolean);

  type Bucket = 'summary' | 'responsibilities' | 'required' | 'preferred' | 'benefits' | 'ignore';
  let bucket: Bucket = 'summary';

  const summaryLines: string[] = [];
  const responsibilities: string[] = [];
  const qualificationsRequired: string[] = [];
  const qualificationsPreferred: string[] = [];
  const benefits: string[] = [];

  const headingMatchers: Array<{ bucket: Bucket; re: RegExp }> = [
    {
      bucket: 'responsibilities',
      re: /^(?:responsibilities|key\s+responsibilities|what\s+you(?:'ll|’ll|\s+will)\s+do|your\s+role|duties|in\s+this\s+role(?:,\s*you\s+will)?|role\s+responsibilities)\s*:?$/i,
    },
    {
      bucket: 'required',
      re: /^(?:qualifications?|required(?:\s+qualifications?)?|requirements?|what\s+you(?:'ll|’ll|\s+will)\s+need(?:\s+to\s+succeed)?|what\s+we(?:'re|’re)\s+looking\s+for|who\s+you\s+are|minimum\s+qualifications?|you\s+might\s+be\s+a\s+good\s+fit\s+if\s+you|must\s+have)\s*:?$/i,
    },
    {
      bucket: 'preferred',
      re: /^(?:preferred(?:\s+qualifications?)?|nice\s+to\s+have|bonus(?:\s+points?)?|good\s+to\s+have|assets?)\s*:?$/i,
    },
    {
      bucket: 'benefits',
      re: /^(?:benefits?|perks?|what\s+we\s+offer|compensation\s*(?:&|and)\s*benefits?)\s*:?$/i,
    },
  ];

  for (const line of lines) {
    if (/^(?:equal[- ]opportunity|we may use artificial intelligence)/i.test(line)) {
      bucket = 'ignore';
      continue;
    }
    const matchedHeading = line.length <= 65 ? headingMatchers.find((h) => h.re.test(line)) : undefined;
    if (matchedHeading) {
      bucket = matchedHeading.bucket;
      continue;
    }
    if (bucket === 'ignore') continue;

    if (/^\(?\s*preferred\s*\)?[\s:]/i.test(line)) {
      qualificationsPreferred.push(line.replace(/^\(?\s*preferred\s*\)?[\s:]+/i, '').trim());
      continue;
    }

    if (bucket === 'summary') summaryLines.push(line);
    else if (bucket === 'responsibilities') responsibilities.push(line);
    else if (bucket === 'required') qualificationsRequired.push(line);
    else if (bucket === 'preferred') qualificationsPreferred.push(line);
    else if (bucket === 'benefits') benefits.push(line);
  }

  return {
    ...(summaryLines.length > 0 ? { summary: summaryLines.join('\n\n') } : {}),
    ...(responsibilities.length > 0 ? { responsibilities } : {}),
    ...(qualificationsRequired.length > 0 ? { qualificationsRequired } : {}),
    ...(qualificationsPreferred.length > 0 ? { qualificationsPreferred } : {}),
    ...(benefits.length > 0 ? { benefits } : {}),
  };
}

export async function analyzeCompetencyMatrix(
  job: JobPosting,
  sections: ResumeSections,
  ollamaConfig: JdAnalyzerOllamaConfig,
): Promise<{
  competencies: CompetencyMatchItem[];
  structuredUpdate: Partial<JobStructuredDetails>;
  fallbackUsed: boolean;
  warning?: string;
}> {
  const parsedStruct = parseStructuredJobDescription(job.description || '');
  const responsibilities =
    job.structuredDetails?.responsibilities?.length
      ? job.structuredDetails.responsibilities
      : parsedStruct.responsibilities ?? [];
  const reqQuals =
    job.structuredDetails?.qualificationsRequired?.length
      ? job.structuredDetails.qualificationsRequired
      : parsedStruct.qualificationsRequired ?? [];
  const prefQuals =
    job.structuredDetails?.qualificationsPreferred?.length
      ? job.structuredDetails.qualificationsPreferred
      : parsedStruct.qualificationsPreferred ?? [];

  // Build candidate competency statements from responsibilities + qualifications
  const rawStatements = Array.from(
    new Set([...responsibilities, ...reqQuals, ...prefQuals].map((s) => s.trim()).filter((s) => s.length >= 12)),
  ).slice(0, 12);

  const resumeCorpus = [
    sections.summary,
    ...(sections.skills ?? []),
    ...(sections.education ?? []).map((e) => `${e.degree} ${e.field ?? ''} ${e.institution}`),
    ...(sections.experience ?? []).flatMap((e) => [e.company, e.role, ...(e.bullets ?? [])]),
    ...(sections.projects ?? []).flatMap((p) => [p.name, p.description, ...(p.technologies ?? [])]),
    ...(sections.certifications ?? []),
  ].join('\n');

  const buildHeuristicMatrix = (): CompetencyMatchItem[] => {
    const lowerCorpus = resumeCorpus.toLowerCase();
    const list =
      rawStatements.length > 0
        ? rawStatements
        : (job.requiredSkills ?? []).map((s) => `Demonstrated hands-on experience with ${s}`);
    return list.map((stmt) => {
      const skillsInStmt = extractSkillsFromText(stmt);
      const matchedSkills = skillsInStmt.filter((sk) => lowerCorpus.includes(sk.toLowerCase()));
      const words = stmt
        .toLowerCase()
        .split(/[^a-z0-9+#]+/)
        .filter((w) => w.length >= 4 && !/^(with|that|this|from|into|your|have|will|work|experience|ability|strong|using|skills|team|knowledge)$/.test(w));
      const matchedWords = words.filter((w) => lowerCorpus.includes(w));
      const ratio = words.length > 0 ? matchedWords.length / words.length : 0;

      if (matchedSkills.length > 0 && ratio >= 0.45) {
        return {
          competency: stmt,
          status: 'shown',
          evidence: `Shown via resume skills/bullets (${matchedSkills.slice(0, 3).join(', ')})`,
        };
      }
      if (matchedSkills.length > 0 || ratio >= 0.35) {
        return {
          competency: stmt,
          status: 'partial',
          evidence: `Partial overlap (${(matchedSkills.length ? matchedSkills : matchedWords).slice(0, 3).join(', ')})`,
        };
      }
      return {
        competency: stmt,
        status: 'not_shown',
        evidence: 'Not shown',
      };
    });
  };

  const prompt = [
    'You are an exact, strict Hirecarta-style ATS competency evaluator.',
    'Compare each competency from the job description strictly against the candidate resume.',
    'Return ONLY a JSON object: { "competencies": [ { "competency": string, "status": "shown" | "partial" | "not_shown", "evidence": string } ] }',
    'Rules:',
    '- Extract 6 to 10 concrete competency statements from the job responsibilities and qualifications (or use the provided statements).',
    '- status = "shown" ONLY if the resume bullets, projects, or education clearly demonstrate doing that task/tool. Set evidence to a short citation (under 14 words, e.g. "UAlberta NLP: engineered Python time-series ML models").',
    '- status = "partial" if there is adjacent/transferable experience. Set evidence to a short gap note (under 14 words).',
    '- status = "not_shown" if there is NO concrete evidence in the resume. Set evidence to "Not shown".',
    '- NEVER invent experience not present in the resume.',
    '',
    `JOB: ${job.title} at ${job.company}`,
    rawStatements.length > 0
      ? `COMPETENCY STATEMENTS:\n${rawStatements.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
      : `JOB DESCRIPTION:\n${cleanRawJobDescription(job.description || '').slice(0, 2600)}`,
    '',
    `CANDIDATE RESUME:\n${resumeCorpus.slice(0, 3200)}`,
  ].join('\n');

  if (ollamaConfig.enabled === false) {
    return {
      competencies: buildHeuristicMatrix(),
      structuredUpdate: parsedStruct,
      fallbackUsed: true,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(ollamaConfig.timeoutMs, 25000));

  try {
    const endpoint = `${ollamaConfig.baseUrl.replace(/\/+$/, '')}/api/chat`;
    const response = await withHostLlmSlot(isHostOllamaUrl(ollamaConfig.baseUrl), () =>
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: ollamaConfig.model,
          stream: false,
          format: 'json',
          options: { temperature: 0.1, num_predict: 900 },
          messages: [{ role: 'user', content: prompt }],
        }),
      }),
    );
    if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
    const json = (await response.json()) as { message?: { content?: string }; response?: string };
    const parsed = extractJsonObject(json.message?.content ?? json.response ?? '');
    const rawItems = Array.isArray(parsed?.competencies) ? parsed.competencies : [];
    const valid: CompetencyMatchItem[] = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const comp = typeof item.competency === 'string' ? item.competency.trim() : '';
        const rawStatus = typeof item.status === 'string' ? item.status.trim().toLowerCase() : 'not_shown';
        const status: CompetencyMatchItem['status'] =
          rawStatus === 'shown' || rawStatus === 'partial' || rawStatus === 'not_shown'
            ? rawStatus
            : 'not_shown';
        const evidence =
          typeof item.evidence === 'string' && item.evidence.trim()
            ? item.evidence.trim()
            : status === 'not_shown'
              ? 'Not shown'
              : 'Matched in resume';
        return { competency: comp, status, evidence };
      })
      .filter((item) => item.competency.length >= 6);

    if (valid.length === 0) throw new Error('Ollama returned empty competency list');
    return { competencies: valid, structuredUpdate: parsedStruct, fallbackUsed: false };
  } catch (err) {
    return {
      competencies: buildHeuristicMatrix(),
      structuredUpdate: parsedStruct,
      fallbackUsed: true,
      warning: `Ollama unavailable (${err instanceof Error ? err.message : 'offline'}); used fast local competency matcher.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function analyzeJobDescription(
  job: JobPosting,
  ollamaConfig: JdAnalyzerOllamaConfig,
): Promise<{
  requirements: ExtractedJdRequirements;
  fallbackUsed: boolean;
  warning?: string;
}> {
  const heuristic = extractJdRequirementsHeuristic(job);

  const jdText = [
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    job.structuredDetails?.responsibilities?.length
      ? `Responsibilities:\n${job.structuredDetails.responsibilities.join('\n')}`
      : '',
    job.structuredDetails?.qualificationsRequired?.length
      ? `Required Qualifications:\n${job.structuredDetails.qualificationsRequired.join('\n')}`
      : '',
    job.structuredDetails?.qualificationsPreferred?.length
      ? `Preferred Qualifications:\n${job.structuredDetails.qualificationsPreferred.join('\n')}`
      : '',
    `Description:\n${(job.description || '').slice(0, 3500)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const prompt = [
    'You are an expert ATS Job Description parser. Extract structured requirements strictly from the provided job posting.',
    'Return ONLY a JSON object with these exact keys:',
    '{',
    '  "requiredSkills": string[],       // 4-14 concrete must-have technical skills, tools, languages, frameworks, or platforms explicitly mentioned',
    '  "preferredSkills": string[],      // 0-10 nice-to-have / bonus skills explicitly mentioned',
    '  "domainKeywords": string[],       // 2-8 role/domain concepts (e.g. "ETL Pipelines", "Distributed Systems", "FinTech", "NLP")',
    '  "yearsRequired": number | null,   // minimum years of experience required (0 if new grad / no experience required, null if unspecified)',
    '  "seniorityLevel": "intern" | "new-grad" | "junior" | "mid" | "senior" | "staff" | "unknown",',
    '  "educationRequirement": "bachelors" | "masters" | "phd" | "none" | "unknown"',
    '}',
    'Do NOT invent skills not present in the job posting. Keep skill labels concise (1-3 words).',
    '',
    jdText,
  ].join('\n');

  if (ollamaConfig.enabled === false) {
    return {
      requirements: heuristic,
      fallbackUsed: true,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(ollamaConfig.timeoutMs, 15000));

  try {
    const endpoint = `${ollamaConfig.baseUrl.replace(/\/+$/, '')}/api/chat`;
    const response = await withHostLlmSlot(isHostOllamaUrl(ollamaConfig.baseUrl), () =>
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: ollamaConfig.model,
          stream: false,
          format: 'json',
          options: { temperature: 0.1, num_predict: 500 },
          messages: [{ role: 'user', content: prompt }],
        }),
      }),
    );

    if (!response.ok) {
      throw new Error(`Ollama returned HTTP ${response.status}`);
    }

    const json = (await response.json()) as { message?: { content?: string }; response?: string };
    const rawContent = json.message?.content ?? json.response ?? '';
    const parsed = extractJsonObject(rawContent);
    if (!parsed) {
      throw new Error('Ollama did not return a valid JSON object');
    }

    const toStringArray = (val: unknown): string[] =>
      Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string') : [];

    const llmReq = dedupePreserveCase([
      ...toStringArray(parsed.requiredSkills),
      ...heuristic.requiredSkills,
    ]).slice(0, 20);
    const reqLower = new Set(llmReq.map((s) => s.toLowerCase()));
    const llmPref = dedupePreserveCase([
      ...toStringArray(parsed.preferredSkills),
      ...heuristic.preferredSkills,
    ])
      .filter((s) => !reqLower.has(s.toLowerCase()))
      .slice(0, 14);
    const llmDomain = dedupePreserveCase([
      ...toStringArray(parsed.domainKeywords),
      ...heuristic.domainKeywords,
    ]).slice(0, 12);

    const years =
      typeof parsed.yearsRequired === 'number' && Number.isFinite(parsed.yearsRequired)
        ? Math.max(0, Math.min(20, Math.round(parsed.yearsRequired)))
        : heuristic.yearsRequired ?? null;

    const validSeniorities = new Set(['intern', 'new-grad', 'junior', 'mid', 'senior', 'staff', 'unknown']);
    const seniority =
      typeof parsed.seniorityLevel === 'string' && validSeniorities.has(parsed.seniorityLevel)
        ? (parsed.seniorityLevel as ExtractedJdRequirements['seniorityLevel'])
        : heuristic.seniorityLevel;

    const validEdus = new Set(['bachelors', 'masters', 'phd', 'none', 'unknown']);
    const edu =
      typeof parsed.educationRequirement === 'string' && validEdus.has(parsed.educationRequirement)
        ? (parsed.educationRequirement as ExtractedJdRequirements['educationRequirement'])
        : heuristic.educationRequirement;

    return {
      requirements: {
        requiredSkills: llmReq,
        preferredSkills: llmPref,
        domainKeywords: llmDomain,
        yearsRequired: years,
        seniorityLevel: seniority,
        educationRequirement: edu,
        analyzedBy: 'ollama',
        analyzedAt: new Date().toISOString(),
      },
      fallbackUsed: false,
    };
  } catch (err) {
    return {
      requirements: heuristic,
      fallbackUsed: true,
      warning: `Ollama JD extraction unavailable (${err instanceof Error ? err.message : 'offline'}); used fast heuristic extraction.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
