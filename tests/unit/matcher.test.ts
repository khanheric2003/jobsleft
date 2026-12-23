import { describe, expect, it } from 'vitest';
import {
  computeMatch,
  extractSkillsFromText,
  rankJobs,
} from '../../src/backend/services/matcher.js';
import {
  createDefaultMasterResume,
  getRoleAutofillPresets,
  normalizeSkillToken,
} from '../../src/shared/constants.js';
import type { JobPosting } from '../../src/shared/types.js';

describe('matcher service', () => {
  it('normalizes skill aliases to canonical tokens', () => {
    expect(normalizeSkillToken('TS')).toBe('typescript');
    expect(normalizeSkillToken('js')).toBe('javascript');
    expect(normalizeSkillToken('NodeJS')).toBe('node.js');
    expect(normalizeSkillToken('k8s')).toBe('kubernetes');
    expect(normalizeSkillToken('Postgres')).toBe('postgresql');
    expect(normalizeSkillToken('ReactJS')).toBe('react');
    expect(normalizeSkillToken('Amazon Web Services')).toBe('aws');
  });

  it('extracts normalized skills and keywords from job prose', () => {
    const extracted = extractSkillsFromText(
      'We build services in TS, NodeJS, Postgres, and GraphQL deployed on k8s!',
    );
    expect(extracted).toContain('typescript');
    expect(extracted).toContain('node.js');
    expect(extracted).toContain('postgresql');
    expect(extracted).toContain('kubernetes');
    expect(extracted).toContain('graphql');
  });

  it('computes matched vs missing skills and keywords accurately', () => {
    const resume = createDefaultMasterResume();
    const breakdown = computeMatch(resume, {
      title: 'Senior Full Stack Engineer',
      description:
        'Looking for TS, React, NodeJS, Postgres, and k8s experience with GraphQL APIs.',
      requiredSkills: ['TS', 'React', 'NodeJS', 'Postgres', 'k8s'],
      preferredSkills: ['GraphQL', 'Docker'],
    });

    expect(breakdown.score).toBeGreaterThanOrEqual(60);
    expect(breakdown.score).toBeLessThan(100);
    expect(breakdown.matchedSkills).toEqual(
      expect.arrayContaining(['typescript', 'react', 'node.js', 'postgresql', 'docker']),
    );
    expect(breakdown.missingSkills).toEqual(
      expect.arrayContaining(['kubernetes', 'graphql']),
    );
    expect(breakdown.keywordCoverage).toBeGreaterThan(0);
    expect(breakdown.keywordCoverage).toBeLessThan(1);
    expect(breakdown.explanation).toContain('Matched');
    expect(breakdown.explanation).toContain('Missing skills');
  });

  it('scores jobs without explicit requiredSkills using extracted description keywords', () => {
    const resume = createDefaultMasterResume();
    const highFit = computeMatch(resume, {
      title: 'Senior Full Stack Engineer',
      description: 'TypeScript, React, Node.js, PostgreSQL, Docker, AWS, Playwright.',
      requiredSkills: [],
      preferredSkills: [],
    });
    const lowFit = computeMatch(resume, {
      title: 'Embedded Firmware Developer',
      description: 'Rust, C++, Terraform, Kubernetes, Kafka.',
      requiredSkills: [],
      preferredSkills: [],
    });

    expect(highFit.score).toBeGreaterThan(lowFit.score);
  });

  it('ranks jobs by descending score, then discoveredAt desc, then id asc', () => {
    const baseJob = (
      id: string,
      score: number,
      discoveredAt: string,
    ): JobPosting => ({
      id,
      source: 'manual',
      title: 'Engineer',
      company: 'Acme',
      location: 'Remote',
      remoteType: 'remote',
      url: `https://example.com/${id}`,
      description: 'TypeScript engineer',
      requiredSkills: ['TypeScript'],
      preferredSkills: [],
      postedAt: discoveredAt,
      discoveredAt,
      match: {
        score,
        matchedSkills: ['typescript'],
        missingSkills: [],
        matchedKeywords: ['typescript'],
        missingKeywords: [],
        keywordCoverage: 1,
        explanation: 'Matched 1/1 required skills.',
      },
    });

    const ranked = rankJobs([
      baseJob('job_b', 75, '2026-01-10T10:00:00.000Z'),
      baseJob('job_c', 90, '2026-01-09T10:00:00.000Z'),
      baseJob('job_a', 75, '2026-01-10T10:00:00.000Z'),
      baseJob('job_d', 75, '2026-01-11T10:00:00.000Z'),
    ]);

    expect(ranked.map((j) => j.id)).toEqual(['job_c', 'job_d', 'job_a', 'job_b']);
  });

  it('extracts cross-industry finance and business skills from job descriptions', () => {
    const extracted = extractSkillsFromText(
      'Seeking a Financial Analyst skilled in Financial Modeling, GAAP, Bloomberg, FP&A, and Business Analysis.',
    );
    expect(extracted).toContain('financial modeling');
    expect(extracted).toContain('gaap');
    expect(extracted).toContain('bloomberg');
    expect(extracted).toContain('fp&a');
    expect(extracted).toContain('business analysis');
  });

  it('returns role-tailored autofill presets for finance vs software vs fallback', () => {
    const financePresets = getRoleAutofillPresets(['Financial Analyst']);
    const financeKeys = financePresets.map((p) => p.key);
    expect(financeKeys).toContain('financial modeling');
    expect(financeKeys).toContain('excel');
    expect(financeKeys).not.toContain('azure cli');
    expect(financeKeys).not.toContain('python');

    const softwarePresets = getRoleAutofillPresets(['Software Engineer']);
    const softwareKeys = softwarePresets.map((p) => p.key);
    expect(softwareKeys).toContain('software development');
    expect(softwareKeys).toContain('python');

    const fallbackPresets = getRoleAutofillPresets([], ['Valuation', 'DCF', 'Capital IQ']);
    const fallbackKeys = fallbackPresets.map((p) => p.key);
    expect(fallbackKeys).toContain('valuation');
    expect(fallbackKeys).toContain('dcf');
  });
});
