import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { groupSkillsByCategory } from '../../src/shared/constants.js';
import type { ResumeSectionKey, TailoredResume } from '../../src/shared/types.js';
import { type MockOllamaServer, startMockOllama } from '../helpers/mock-ollama.js';
import { type TestServerHandle, startTestServer } from '../helpers/test-server.js';

describe('resume tailoring & ollama fallback', () => {
  let mockOllama: MockOllamaServer;
  let server: TestServerHandle;
  let jobId: string;

  beforeEach(async () => {
    mockOllama = await startMockOllama('llama3.2');
    server = await startTestServer({
      ollamaBaseUrl: mockOllama.baseUrl,
      ollamaModel: 'llama3.2',
      ollamaTimeoutMs: 3000,
    });

    const jobRes = await fetch(`${server.baseUrl}/api/jobs/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Senior TypeScript Engineer',
        company: 'TailorCo',
        url: 'https://example.com/jobs/tailor-1',
        description: 'Build TypeScript, React, Node.js, PostgreSQL, and GraphQL services on AWS.',
        requiredSkills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'GraphQL'],
      }),
    });
    const jobData = (await jobRes.json()) as { job: { id: string } };
    jobId = jobData.job.id;
  });

  afterEach(async () => {
    await server.close();
    await mockOllama.close();
  });

  it('initializes v1 from master resume and creates immutable version snapshots on edit', async () => {
    const initRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}`);
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as { ok: boolean; tailoredResume: TailoredResume };

    expect(initBody.ok).toBe(true);
    expect(initBody.tailoredResume.id).toBe(`tr_${jobId}`);
    expect(initBody.tailoredResume.version).toBe(1);
    expect(initBody.tailoredResume.versions).toHaveLength(1);
    expect(initBody.tailoredResume.versions[0].version).toBe(1);

    const v1Summary = initBody.tailoredResume.sections.summary;

    // Manual edit creates v2 while keeping v1 immutable
    const editRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        note: 'Manual summary polish',
        sections: {
          summary: 'Manual v2 summary tailored for TailorCo.',
        },
      }),
    });
    expect(editRes.status).toBe(200);
    const editBody = (await editRes.json()) as { tailoredResume: TailoredResume };
    expect(editBody.tailoredResume.version).toBe(2);
    expect(editBody.tailoredResume.versions).toHaveLength(2);
    expect(editBody.tailoredResume.versions[0].sections.summary).toBe(v1Summary);
    expect(editBody.tailoredResume.versions[1].sections.summary).toBe(
      'Manual v2 summary tailored for TailorCo.',
    );
    expect(editBody.tailoredResume.rawText).toContain('Manual v2 summary tailored for TailorCo.');

    // createNewVersion: false updates in place without incrementing version
    const inPlaceRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        createNewVersion: false,
        sections: {
          certifications: ['AWS Certified Developer - Associate', 'GraphQL Associate'],
        },
      }),
    });
    expect(inPlaceRes.status).toBe(200);
    const inPlaceBody = (await inPlaceRes.json()) as { tailoredResume: TailoredResume };
    expect(inPlaceBody.tailoredResume.version).toBe(2);
    expect(inPlaceBody.tailoredResume.sections.certifications).toContain('GraphQL Associate');
  });

  it('chats with mock Ollama across section types and applies validated suggestions', async () => {
    const sectionsToTest: ResumeSectionKey[] = ['summary', 'skills', 'experience'];

    for (const targetSection of sectionsToTest) {
      const chatRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetSection,
          instruction: `Tailor my ${targetSection} section for TailorCo.`,
        }),
      });
      expect(chatRes.status).toBe(200);
      const chatData = (await chatRes.json()) as {
        ok: boolean;
        fallbackUsed: boolean;
        suggestion: { targetSection: ResumeSectionKey; proposedValue: unknown; previewText: string };
        chatEntry: { id: string; applied?: boolean };
        tailoredResume: TailoredResume;
      };

      expect(chatData.ok).toBe(true);
      expect(chatData.fallbackUsed).toBe(false);
      expect(chatData.suggestion.targetSection).toBe(targetSection);
      expect(chatData.suggestion.previewText).toBeTruthy();

      const applyRes = await fetch(
        `${server.baseUrl}/api/resumes/tailored/${jobId}/apply-suggestion`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatMessageId: chatData.chatEntry.id,
            note: `Applied ${targetSection} suggestion`,
          }),
        },
      );
      expect(applyRes.status).toBe(200);
      const applyData = (await applyRes.json()) as { ok: boolean; tailoredResume: TailoredResume };
      expect(applyData.ok).toBe(true);
      const marked = applyData.tailoredResume.chatHistory.find(
        (m) => m.id === chatData.chatEntry.id,
      );
      expect(marked?.applied).toBe(true);
    }

    expect(mockOllama.requests.some((r) => r.url.includes('/api/chat'))).toBe(true);
  });

  it('falls back gracefully when Ollama returns malformed output or is unreachable', async () => {
    // 1. Malformed output from Ollama
    mockOllama.setMode('malformed');
    const malformedRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetSection: 'skills',
        instruction: 'Add missing skills like GraphQL.',
      }),
    });
    expect(malformedRes.status).toBe(200);
    const malformedBody = (await malformedRes.json()) as {
      ok: boolean;
      fallbackUsed: boolean;
      warning?: string;
      suggestion: { targetSection: string; proposedValue: string[] };
    };
    expect(malformedBody.ok).toBe(true);
    expect(malformedBody.fallbackUsed).toBe(true);
    expect(malformedBody.warning).toBeTruthy();
    expect(malformedBody.suggestion.targetSection).toBe('skills');
    expect(Array.isArray(malformedBody.suggestion.proposedValue)).toBe(true);

    // 2. Unreachable Ollama port
    await fetch(`${server.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ollamaBaseUrl: 'http://127.0.0.1:1',
        ollamaTimeoutMs: 800,
      }),
    });

    const offlineRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${jobId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetSection: 'summary',
        instruction: 'Emphasize GraphQL and PostgreSQL.',
      }),
    });
    expect(offlineRes.status).toBe(200);
    const offlineBody = (await offlineRes.json()) as {
      ok: boolean;
      fallbackUsed: boolean;
      warning?: string;
      suggestion: { targetSection: string; proposedValue: string };
    };
    expect(offlineBody.ok).toBe(true);
    expect(offlineBody.fallbackUsed).toBe(true);
    expect(offlineBody.warning).toBeTruthy();
    expect(typeof offlineBody.suggestion.proposedValue).toBe('string');
  });

  it('groups appended JD skills cleanly into Data Engineering, Core Concepts, and Methodologies without dropping originals', () => {
    const groups = groupSkillsByCategory([
      'Python',
      'TypeScript',
      'React',
      'PostgreSQL',
      'Data Pipelines',
      'Data Modeling',
      'System Design',
      'Data Structures',
      'Agile/Scrum',
      'Software Development Life Cycle (SDLC)',
    ]);
    const byLabel = new Map(groups.map((g) => [g.label, g.items]));
    expect(byLabel.get('Languages')).toEqual(['Python', 'TypeScript']);
    expect(byLabel.get('Frontend')).toEqual(['React']);
    expect(byLabel.get('Databases')).toEqual(['PostgreSQL']);
    expect(byLabel.get('Data Engineering')).toEqual(['Data Pipelines', 'Data Modeling']);
    expect(byLabel.get('Core Concepts')).toEqual(['System Design', 'Data Structures']);
    expect(byLabel.get('Methodologies')).toEqual([
      'Agile/Scrum',
      'Software Development Life Cycle (SDLC)',
    ]);
  });
});
