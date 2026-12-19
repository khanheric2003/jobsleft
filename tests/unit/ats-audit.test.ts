import { describe, expect, it } from 'vitest';
import { createDefaultMasterResume } from '../../src/shared/constants.js';
import type { JobPosting } from '../../src/shared/types.js';
import { extractJdRequirementsHeuristic } from '../../src/backend/services/jd-analyzer.js';
import { computeMatch } from '../../src/backend/services/matcher.js';
import { auditResume, generateAuditIssueAiFix } from '../../src/backend/services/resume-auditor.js';

function makeSampleJob(overrides: Partial<JobPosting> = {}): JobPosting {
  return {
    id: 'job_test_ats',
    source: 'linkedin',
    title: 'New Grad Data & Software Engineer',
    company: 'TestCorp',
    location: 'Edmonton, AB',
    remoteType: 'hybrid',
    url: 'https://www.linkedin.com/jobs/view/9999999999/',
    description:
      'We are hiring a New Grad Software Engineer with 0+ years of experience and a Bachelor of Science in Computer Science. Must have Python, SQL, Snowflake, Apache Airflow, and FastAPI. Preferred qualifications: dbt, Power BI, and Kubernetes.',
    requiredSkills: [],
    preferredSkills: [],
    postedAt: new Date().toISOString(),
    discoveredAt: new Date().toISOString(),
    match: {
      score: 0,
      matchedSkills: [],
      missingSkills: [],
      matchedKeywords: [],
      missingKeywords: [],
      keywordCoverage: 0,
      explanation: '',
    },
    ...overrides,
  };
}

describe('JD Analyzer & Multi-Dimension ATS Matcher', () => {
  it('extracts dynamic tools outside static dictionary plus years/seniority/education', () => {
    const job = makeSampleJob();
    const req = extractJdRequirementsHeuristic(job);

    expect(req.requiredSkills.map((s) => s.toLowerCase())).toContain('snowflake');
    expect(req.requiredSkills.map((s) => s.toLowerCase())).toContain('apache airflow');
    expect(req.requiredSkills.map((s) => s.toLowerCase())).toContain('fastapi');
    expect(req.preferredSkills.map((s) => s.toLowerCase())).toContain('dbt');
    expect(req.yearsRequired).toBe(0);
    expect(req.seniorityLevel).toBe('new-grad');
    expect(req.educationRequirement).toBe('bachelors');
  });

  it('computes 4-dimension match breakdown with gap explanations', () => {
    const resume = createDefaultMasterResume();
    const job = makeSampleJob();
    const req = extractJdRequirementsHeuristic(job);
    job.structuredDetails = { extractedRequirements: req };

    const match = computeMatch(resume, job);
    expect(match.dimensions).toBeDefined();
    expect(match.dimensions!.skills).toBeGreaterThanOrEqual(0);
    expect(match.dimensions!.experienceLevel).toBeGreaterThanOrEqual(80);
    expect(match.dimensions!.educationMatch).toBeGreaterThanOrEqual(90);
    expect(match.dimensions!.bulletAlignment).toBeGreaterThanOrEqual(0);
    expect(match.dimensions!.gaps.length).toBeGreaterThan(0);
  });
});

describe('Resume Auditor & Experience/Project Bullet Fixes', () => {
  it('flags missing metrics and weak openers across BOTH Experience and Projects bullets', () => {
    const resume = createDefaultMasterResume();
    resume.experience = [
      {
        id: 'exp_1',
        company: 'Acme',
        role: 'Engineer',
        startDate: 'Jan 2025',
        endDate: 'Present',
        bullets: ['Responsible for building internal dashboards for the team.'],
      },
    ];
    resume.projects = [
      {
        id: 'proj_1',
        name: 'Termicomm',
        description: 'Worked on a C++ chat server without any metrics.',
        technologies: ['C++'],
      },
    ];

    const report = auditResume(resume);
    expect(report.urgentCount).toBeGreaterThanOrEqual(2);
    expect(report.criticalCount).toBeGreaterThanOrEqual(2);

    const expMetric = report.issues.find((i) => i.section === 'experience' && i.category === 'metrics');
    const projMetric = report.issues.find((i) => i.section === 'projects' && i.category === 'metrics');
    expect(expMetric).toBeDefined();
    expect(projMetric).toBeDefined();
    expect(projMetric?.canAiFix).toBe(true);
  });

  it('applies fallback AI fix directly to a Project bullet when Ollama is unreachable', async () => {
    const resume = createDefaultMasterResume();
    resume.projects = [
      {
        id: 'proj_1',
        name: 'Termicomm',
        description: 'Worked on a C++ chat server for local users.',
        technologies: ['C++'],
      },
    ];

    const report = auditResume(resume);
    const projIssue = report.issues.find((i) => i.section === 'projects' && i.canAiFix)!;
    expect(projIssue).toBeDefined();

    const fixed = await generateAuditIssueAiFix({
      issue: projIssue,
      sections: resume,
      ollamaBaseUrl: 'http://127.0.0.1:1',
      ollamaModel: 'llama3.2',
      timeoutMs: 500,
    });

    expect(fixed.fallbackUsed).toBe(true);
    expect(fixed.updatedSections.projects[0].description).not.toContain('Worked on');
    expect(fixed.updatedSections.projects[0].description).toContain('Engineered');
  });
});
