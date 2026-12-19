import { describe, expect, it } from 'vitest';
import {
  buildGroundingPromptBlock,
  extractTruthfulnessInventory,
  verifyRewriteTruthfulness,
} from '../../src/backend/services/truthfulness-guard.js';
import type { JobPosting, ResumeSections } from '../../src/shared/types.js';

const baseSections: ResumeSections = {
  summary:
    'Full-Stack Software Engineer with experience in TypeScript, Python, React, and Azure DevOps.',
  skills: ['TypeScript', 'Python', 'React', 'Docker', 'Azure DevOps', 'Google Cloud', 'Firebase', 'Supabase'],
  experience: [
    {
      id: 'exp_fpt',
      company: 'FPT',
      role: 'Software Engineer Intern',
      startDate: 'Sep 2024',
      endDate: 'Feb 2025',
      bullets: [
        'Architected a RAG-based Neo4j chatbot using LangChain and Python to process 1,000+ documents, reducing retrieval time by 20% compared to legacy search methods, and managed the CI/CD pipeline via Azure DevOps.',
      ],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

const devopsJob: JobPosting = {
  id: 'job_devops',
  source: 'manual',
  title: 'DevOps / Full Stack Software Developer',
  company: 'Qualisure Diagnostics Inc.',
  location: 'Calgary, AB',
  url: 'https://example.com/devops',
  description:
    'Build and maintain CI/CD pipelines on AWS with Terraform, deployment checks, release traceability, and rollback procedures.',
  requiredSkills: ['AWS', 'Terraform', 'Docker', 'Python', 'CI/CD'],
  preferredSkills: ['Azure'],
  atsType: 'generic',
  match: {
    score: 78,
    matchedSkills: ['Docker', 'Python', 'CI/CD'],
    missingSkills: ['AWS', 'Terraform'],
    matchedKeywords: ['Docker', 'Python', 'CI/CD'],
    missingKeywords: ['AWS', 'Terraform'],
    keywordCoverage: 0.6,
    explanation: 'Good match',
  },
  discoveredAt: new Date().toISOString(),
  postedAt: new Date().toISOString(),
  remoteType: 'onsite',
};

describe('truthfulness-guard', () => {
  it('computes forbidden JD tech not present in base resume (AWS, Terraform)', () => {
    const inv = extractTruthfulnessInventory({ baseSections, job: devopsJob });
    expect(inv.allowedTech.has('azure devops')).toBe(true);
    expect(inv.allowedTech.has('aws')).toBe(false);
    expect(inv.forbiddenTech).toContain('AWS');
    expect(inv.forbiddenTech).toContain('Terraform');

    const promptBlock = buildGroundingPromptBlock(inv, 'strict');
    expect(promptBlock).toContain('STRICT (ZERO EXAGGERATION)');
    expect(promptBlock).toContain('AWS');
    expect(promptBlock).toContain('Terraform');
  });

  it('blocks hallucinated "on AWS" and "rollback procedures" in strict mode', () => {
    const inv = extractTruthfulnessInventory({ baseSections, job: devopsJob });
    const orig = baseSections.experience[0].bullets[0];
    const hallucinated =
      'Implemented and managed CI/CD pipelines for automated builds, tests, and releases, enhancing deployment checks, release traceability, and rollback procedures on AWS.';

    const strictCheck = verifyRewriteTruthfulness({
      originalText: orig,
      rewrittenText: hallucinated,
      inventory: inv,
      strictness: 'strict',
    });
    expect(strictCheck.ok).toBe(false);
    expect(strictCheck.violations.some((v) => v.type === 'unverified_tech' && v.term === 'AWS')).toBe(true);
    expect(strictCheck.violations.some((v) => v.type === 'scope_inflation' && v.term === 'rollback procedures')).toBe(
      true,
    );
    expect(strictCheck.violations.some((v) => v.type === 'scope_inflation' && v.term === 'release traceability')).toBe(
      true,
    );

    // Balanced mode still hard-blocks unverified AWS!
    const balancedCheck = verifyRewriteTruthfulness({
      originalText: orig,
      rewrittenText: hallucinated,
      inventory: inv,
      strictness: 'balanced',
    });
    expect(balancedCheck.ok).toBe(false);
    expect(balancedCheck.violations.some((v) => v.type === 'unverified_tech' && v.term === 'AWS')).toBe(true);
  });

  it('blocks invented or mutated metrics', () => {
    const inv = extractTruthfulnessInventory({ baseSections, job: devopsJob });
    const orig = baseSections.experience[0].bullets[0];
    const inflated =
      'Architected a RAG-based Neo4j chatbot using LangChain and Python to process 5,000+ documents, reducing retrieval time by 45%, and managed the CI/CD pipeline via Azure DevOps.';

    const res = verifyRewriteTruthfulness({
      originalText: orig,
      rewrittenText: inflated,
      inventory: inv,
      strictness: 'balanced',
    });
    expect(res.ok).toBe(false);
    expect(res.violations.some((v) => v.type === 'invented_metric' && v.term === '45%')).toBe(true);
    expect(res.violations.some((v) => v.type === 'invented_metric' && v.term === '5,000+')).toBe(true);
  });

  it('allows clean truthful polish keeping Azure DevOps and exact metrics', () => {
    const inv = extractTruthfulnessInventory({ baseSections, job: devopsJob });
    const orig = baseSections.experience[0].bullets[0];
    const cleanRewrite =
      'Built a RAG-based Neo4j chatbot in Python and LangChain over 1,000+ documents, cutting retrieval latency by 20% while managing the Azure DevOps CI/CD pipeline.';

    const res = verifyRewriteTruthfulness({
      originalText: orig,
      rewrittenText: cleanRewrite,
      inventory: inv,
      strictness: 'strict',
    });
    expect(res.ok).toBe(true);
    expect(res.violations).toHaveLength(0);
  });

  it('respects userNote for truthful context and neverClaimTerms for hard bans', () => {
    const inv = extractTruthfulnessInventory({
      baseSections,
      job: devopsJob,
      neverClaimTerms: ['SAP'],
    });
    const orig = baseSections.experience[0].bullets[0];

    const withNote = verifyRewriteTruthfulness({
      originalText: orig,
      rewrittenText:
        'Built a RAG-based Neo4j chatbot in Python and LangChain over 1,000+ documents, cutting retrieval time by 20% and managing Azure DevOps CI/CD pipelines with Terraform scripts.',
      inventory: inv,
      strictness: 'strict',
      userNote: 'wrote Terraform scripts for staging',
    });
    expect(withNote.ok).toBe(true);

    const withBanned = verifyRewriteTruthfulness({
      originalText: orig,
      rewrittenText:
        'Built a RAG-based Neo4j chatbot in Python and LangChain over 1,000+ documents, cutting retrieval time by 20% and integrating with SAP via Azure DevOps.',
      inventory: inv,
      strictness: 'balanced',
    });
    expect(withBanned.ok).toBe(false);
    expect(withBanned.violations.some((v) => v.term === 'SAP')).toBe(true);
  });

  it('blocks boastful/JD-parroted summaries and accepts evidence-anchored summaries', () => {
    const richBase: ResumeSections = {
      ...baseSections,
      summary:
        'Full-Stack Software Engineer specializing in scalable web applications and applied machine learning. Blends product development experience including delivering an e-commerce platform that drove a 15% conversion lift and a firmware toolbox that reduced configuration time by 20% with a proven research background. Co-authored a paper on LLM-ETL systems and led an NLP project securing global Top 1 and Top 3 finishes at ACL SemEval 2026.',
      experience: [
        ...baseSections.experience,
        {
          id: 'exp_ualberta',
          company: 'University of Alberta',
          role: 'Undergraduate Student Researcher',
          startDate: 'Sep 2025',
          endDate: 'May 2026',
          bullets: [
            'Streamlined data preprocessing for longitudinal essay datasets, reducing model training time by 20% and enabling the evaluation of more than 10,000 text records.',
          ],
        },
      ],
    };
    const inv = extractTruthfulnessInventory({ baseSections: richBase, job: devopsJob });

    const badSummary =
      'Machine learning specialist with 0-2 years experience in predictive modeling, hypothesis testing, and feature engineering. Developed and evaluated models to improve lending decisions, collaborated with scientists and engineers to refine data-driven systems, and documented methodologies for reproducible scientific workflows.';

    const badRes = verifyRewriteTruthfulness({
      originalText: richBase.summary,
      rewrittenText: badSummary,
      inventory: inv,
      strictness: 'strict',
      isSummary: true,
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.violations.some((v) => v.type === 'boastful_title' && v.term === 'specialist')).toBe(true);
    expect(badRes.violations.some((v) => v.type === 'jd_parroting' && v.term === 'lending decisions')).toBe(true);
    expect(badRes.violations.some((v) => v.type === 'missing_resume_evidence')).toBe(true);

    const goodSummary =
      'Full-stack software engineer and applied ML researcher experienced in scalable systems and Python time-series modeling. Co-developed an e-commerce platform that lifted conversion 15% over the legacy system; streamlined longitudinal essay preprocessing, cutting training time 20% and enabling evaluation of more than 10,000 records. Co-authored multi-agent LLM research and led NLP work earning global Top 1 and Top 3 at ACL SemEval 2026.';

    const goodRes = verifyRewriteTruthfulness({
      originalText: richBase.summary,
      rewrittenText: goodSummary,
      inventory: inv,
      strictness: 'strict',
      isSummary: true,
    });
    expect(goodRes.ok).toBe(true);
  });
});
