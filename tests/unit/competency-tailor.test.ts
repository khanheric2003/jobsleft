import { describe, expect, it } from 'vitest';
import {
  mapCompetenciesHeuristic,
  runClosedLoopCompetencyTailoring,
} from '../../src/backend/services/competency-tailor.js';
import type { JobPosting, ResumeSections } from '../../src/shared/types.js';

const sampleSections: ResumeSections = {
  summary:
    'Full-Stack Software Engineer specializing in scalable web applications, cloud pipelines, and applied machine learning.',
  skills: ['TypeScript', 'Python', 'React', 'Docker', 'Azure DevOps', 'Firebase', 'PostgreSQL'],
  experience: [
    {
      id: 'exp_fpt',
      company: 'FPT',
      role: 'Software Engineer Intern',
      startDate: 'Sep 2024',
      endDate: 'Feb 2025',
      bullets: [
        'Architected a RAG-based Neo4j chatbot using LangChain and Python to process 1,000+ documents and managed the CI/CD pipeline via Azure DevOps.',
        'Streamlined the LLM-powered ETL pipeline for production release, increasing records processed per hour by 35%.',
      ],
    },
    {
      id: 'exp_taiko',
      company: 'TaikoHub',
      role: 'Contract Full-stack Developer',
      startDate: 'Jun 2025',
      endDate: 'Present',
      bullets: [
        'Co-developed a responsive e-commerce ordering platform with React and Next.js that increased conversion rates by 15%.',
      ],
    },
  ],
  projects: [
    {
      id: 'proj_zk',
      name: 'Zero-Knowledge Cloud Storage Pooler',
      technologies: ['C#', '.NET 9', 'AES-GCM'],
      description: [
        'Architected a C#/.NET 9 cloud storage aggregator pooling multiple cloud accounts behind a virtual filesystem layer.',
        'Engineered an asynchronous streaming pipeline to concurrently authenticate and encrypt/decrypt data using AES-GCM.',
      ].join('\n'),
    },
    {
      id: 'proj_asc',
      name: 'ASC Social Platform',
      technologies: ['React', 'TypeScript', 'Firebase'],
      description: [
        'Collaborated with Alzheimer Calgary to build an accessible React and TypeScript web platform for 50+ staff.',
        'Optimized a serverless Firebase backend with granular security rules to reduce query latency to sub-200ms.',
      ].join('\n'),
    },
  ],
  education: [
    {
      id: 'edu_ualberta',
      institution: 'University of Alberta',
      degree: 'Bachelor of Science',
      field: 'Computer Science, AI focus',
      graduationDate: 'Jun 2026',
    },
  ],
  certifications: ['UofA Applied Data Science Certification'],
};

const sampleJob: JobPosting = {
  id: 'job_test_comp',
  source: 'manual',
  title: 'AI & Automation Software Engineer',
  company: 'Acme Corp',
  location: 'Edmonton, AB',
  url: 'https://example.com/jobs/1',
  description:
    'Responsibilities:\n- Build and maintain CI/CD pipelines for automated builds and releases.\n- Apply identity, access and data-protection controls to every integration.\n- Develop and maintain SharePoint Lists and Power Apps for ERP fleet approvals.',
  requiredSkills: ['Python', 'CI/CD', 'Azure'],
  preferredSkills: [],
  remoteType: 'onsite',
  atsType: 'greenhouse',
  match: {
    score: 75,
    matchedSkills: ['Python', 'CI/CD'],
    missingSkills: ['SharePoint'],
    matchedKeywords: ['Python', 'CI/CD'],
    missingKeywords: ['SharePoint'],
    keywordCoverage: 0.67,
    explanation: 'Good match',
  },
  postedAt: new Date().toISOString(),
  discoveredAt: new Date().toISOString(),
};

describe('competency-tailor', () => {
  it('maps real competencies to best-fitting bullets and flags absent tools as unbridgeable', () => {
    const targets = mapCompetenciesHeuristic(
      [
        'Build and maintain CI/CD pipelines for automated builds, tests, and releases',
        'Apply identity, access and data-protection controls to every integration',
        'Develop and maintain SharePoint Lists and Power Apps for ERP fleet approvals',
      ],
      sampleSections,
    );

    expect(targets).toHaveLength(3);
    // CI/CD maps to FPT CI/CD bullet
    expect(targets[0].targetType).toBe('experience');
    expect(targets[0].entryId).toBe('exp_fpt');
    expect(targets[0].bulletIndex).toBe(0);

    // Identity/access/data-protection maps to Zero-Knowledge AES-GCM or ASC Firebase security bullet
    expect(targets[1].targetType).toBe('projects');
    expect(['proj_zk', 'proj_asc']).toContain(targets[1].entryId);

    // SharePoint Lists + Power Apps + ERP fleet is genuinely absent -> unbridgeable
    expect(targets[2].targetType).toBe('unbridgeable');
  });

  it('preserves all experiences, projects, and exact bullet counts in offline fallback mode', async () => {
    const result = await runClosedLoopCompetencyTailoring({
      sections: sampleSections,
      job: sampleJob,
      selectedCompetencies: [
        'Build and maintain CI/CD pipelines for automated builds, tests, and releases',
        'Develop and maintain SharePoint Lists and Power Apps for ERP fleet approvals',
      ],
      ollamaConfig: {
        baseUrl: 'http://127.0.0.1:1',
        model: 'test-offline',
        timeoutMs: 1000,
        enabled: false,
      },
    });

    expect(result.updatedSections.experience).toHaveLength(sampleSections.experience.length);
    expect(result.updatedSections.experience[0].bullets).toHaveLength(
      sampleSections.experience[0].bullets.length,
    );
    expect(result.updatedSections.experience[1].bullets).toHaveLength(
      sampleSections.experience[1].bullets.length,
    );
    expect(result.updatedSections.projects).toHaveLength(sampleSections.projects.length);
    expect(result.updatedSections.projects[0].description.split('\n')).toHaveLength(2);
    expect(result.updatedSections.projects[1].description.split('\n')).toHaveLength(2);

    // Unbridgeable SharePoint/ERP gap is honestly flagged instead of fabricated
    expect(result.unbridgeableGaps.some((g) => /SharePoint/i.test(g.competency))).toBe(true);
    expect(result.verifiedCompetencies.length).toBeGreaterThan(0);
  });
});
