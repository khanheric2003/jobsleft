import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  EducationItem,
  ExperienceItem,
  ProjectItem,
  ResumeSectionKey,
  SuggestedSectionEdit,
} from '../../src/shared/types.js';

export type MockOllamaMode = 'normal' | 'malformed' | 'error';

export interface RecordedOllamaRequest {
  method: string;
  url: string;
  body: unknown;
}

export interface MockOllamaServer {
  baseUrl: string;
  port: number;
  requests: RecordedOllamaRequest[];
  setMode: (mode: MockOllamaMode) => void;
  setNextSuggestion: (suggestion: Partial<SuggestedSectionEdit> | null) => void;
  resetRequests: () => void;
  close: () => Promise<void>;
}

function detectTargetSection(body: Record<string, unknown>): ResumeSectionKey {
  const messages = Array.isArray(body.messages)
    ? (body.messages as Array<{ role?: string; content?: string }>)
    : [];
  const combined = messages.map((m) => m.content ?? '').join('\n');

  // 1. Explicit JSON property ("targetSection": "summary") takes highest priority
  const jsonMatch = combined.match(
    /"targetSection"\s*:\s*"(summary|skills|experience|education|projects|certifications)"/i,
  );
  if (jsonMatch?.[1]) {
    return jsonMatch[1].toLowerCase() as ResumeSectionKey;
  }

  // 2. Explicit labeled line (e.g. "Target section: summary") before generic text scans
  const explicitMatch = combined.match(
    /target\s*section\s*[:=]\s*["']?(summary|skills|experience|education|projects|certifications)["']?/i,
  );
  if (explicitMatch?.[1]) {
    return explicitMatch[1].toLowerCase() as ResumeSectionKey;
  }

  // 3. Fallback to quoted section key or word-boundary scan
  const lower = combined.toLowerCase();
  const orderedSections: ResumeSectionKey[] = [
    'certifications',
    'experience',
    'education',
    'projects',
    'skills',
    'summary',
  ];
  for (const section of orderedSections) {
    if (lower.includes(`"${section}"`) || lower.includes(`section: ${section}`)) {
      return section;
    }
  }
  for (const section of orderedSections) {
    if (new RegExp(`\\b${section}\\b`, 'i').test(lower)) {
      return section;
    }
  }
  return 'summary';
}

function buildDefaultSuggestion(targetSection: ResumeSectionKey): SuggestedSectionEdit {
  switch (targetSection) {
    case 'summary':
      return {
        targetSection: 'summary',
        rationale: 'Aligned summary with target role TypeScript, React, Node.js, and cloud-native requirements.',
        previewText:
          'Tailored Senior Full Stack Engineer with 5+ years delivering TypeScript, React, Node.js, PostgreSQL, and AWS systems.',
        proposedValue:
          'Tailored Senior Full Stack Engineer with 5+ years delivering TypeScript, React, Node.js, PostgreSQL, and AWS systems.',
      };
    case 'skills':
      return {
        targetSection: 'skills',
        rationale: 'Highlighted core full-stack skills and added role-aligned technical keywords.',
        previewText: 'TypeScript, React, Node.js, PostgreSQL, Docker, AWS, GraphQL, Playwright',
        proposedValue: [
          'TypeScript',
          'React',
          'Node.js',
          'PostgreSQL',
          'Docker',
          'AWS',
          'GraphQL',
          'Playwright',
        ],
      };
    case 'experience': {
      const value: ExperienceItem[] = [
        {
          id: 'exp_1',
          company: 'CloudScale Systems',
          role: 'Senior Full Stack Engineer',
          location: 'San Francisco, CA',
          startDate: '2022-03',
          endDate: 'Present',
          bullets: [
            'Architected high-throughput TypeScript and Node.js APIs backed by PostgreSQL and Docker on AWS.',
            'Built React workflows and automated Playwright E2E test suites reducing regressions by 45%.',
          ],
        },
      ];
      return {
        targetSection: 'experience',
        rationale: 'Emphasized measurable API throughput and automated verification achievements.',
        previewText: 'Senior Full Stack Engineer — CloudScale Systems (2 bullets updated)',
        proposedValue: value,
      };
    }
    case 'education': {
      const value: EducationItem[] = [
        {
          id: 'edu_1',
          institution: 'University of California, Berkeley',
          degree: 'B.S.',
          field: 'Computer Science & Distributed Systems',
          graduationDate: '2019',
          gpa: '3.8',
        },
      ];
      return {
        targetSection: 'education',
        rationale: 'Highlighted distributed systems focus in Computer Science degree.',
        previewText: 'UC Berkeley — B.S. in Computer Science & Distributed Systems (2019)',
        proposedValue: value,
      };
    }
    case 'projects': {
      const value: ProjectItem[] = [
        {
          id: 'proj_1',
          name: 'Workflow Automator',
          description: 'End-to-end developer workflow CLI and Playwright automation suite.',
          technologies: ['TypeScript', 'Node.js', 'React', 'Playwright', 'Docker'],
          url: 'https://github.com/alex-jordan-dev/workflow-automator',
        },
      ];
      return {
        targetSection: 'projects',
        rationale: 'Emphasized automation and containerization technologies in featured project.',
        previewText: 'Workflow Automator [TypeScript, Node.js, React, Playwright, Docker]',
        proposedValue: value,
      };
    }
    case 'certifications':
      return {
        targetSection: 'certifications',
        rationale: 'Formatted cloud certification for ATS keyword extraction.',
        previewText: 'AWS Certified Developer - Associate; Certified Kubernetes Application Developer (In Progress)',
        proposedValue: [
          'AWS Certified Developer - Associate',
          'Certified Kubernetes Application Developer (In Progress)',
        ],
      };
  }
}

export async function startMockOllama(modelName = 'llama3.2'): Promise<MockOllamaServer> {
  let mode: MockOllamaMode = 'normal';
  let nextSuggestionOverride: Partial<SuggestedSectionEdit> | null = null;
  const requests: RecordedOllamaRequest[] = [];

  const server = http.createServer(async (req, res) => {
    const url = req.url || '/';
    const method = req.method || 'GET';

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let parsedBody: unknown = rawBody;
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
    }

    requests.push({ method, url, body: parsedBody });

    if (method === 'GET' && url.startsWith('/api/tags')) {
      if (mode === 'error') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Mock Ollama tags error' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: modelName, model: modelName }] }));
      return;
    }

    if (method === 'POST' && url.startsWith('/api/chat')) {
      if (mode === 'error') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Mock Ollama internal error' }));
        return;
      }

      if (mode === 'malformed') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: modelName,
            created_at: new Date().toISOString(),
            message: {
              role: 'assistant',
              content: 'NOT_VALID_JSON {{{ invalid schema',
            },
            done: true,
          }),
        );
        return;
      }

      const bodyObj =
        parsedBody && typeof parsedBody === 'object' ? (parsedBody as Record<string, unknown>) : {};
      const targetSection = detectTargetSection(bodyObj);
      const baseSuggestion = buildDefaultSuggestion(targetSection);
      const merged: SuggestedSectionEdit = {
        ...baseSuggestion,
        ...(nextSuggestionOverride ?? {}),
        targetSection: nextSuggestionOverride?.targetSection ?? baseSuggestion.targetSection,
      };
      nextSuggestionOverride = null;

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: typeof bodyObj.model === 'string' ? bodyObj.model : modelName,
          created_at: new Date().toISOString(),
          message: {
            role: 'assistant',
            content: JSON.stringify({
              proposedValue: merged.proposedValue,
              rationale: merged.rationale,
              previewText: merged.previewText,
            }),
          },
          done: true,
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    port: addr.port,
    requests,
    setMode: (nextMode) => {
      mode = nextMode;
    },
    setNextSuggestion: (suggestion) => {
      nextSuggestionOverride = suggestion;
    },
    resetRequests: () => {
      requests.length = 0;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
