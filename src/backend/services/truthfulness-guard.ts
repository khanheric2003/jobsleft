import type {
  JobPosting,
  ResumeSections,
  TruthfulnessStrictness,
} from '../../shared/types.js';

export interface TruthfulnessInventory {
  allowedTech: Set<string>;
  forbiddenTech: string[];
  neverClaimTerms: string[];
  baseCorpusLower: string;
}

export interface TruthfulnessViolation {
  type:
    | 'unverified_tech'
    | 'invented_metric'
    | 'scope_inflation'
    | 'boastful_title'
    | 'jd_parroting'
    | 'missing_resume_evidence'
    | 'excessive_bloat';
  term: string;
  detail: string;
}

export interface TruthfulnessCheckResult {
  ok: boolean;
  violations: TruthfulnessViolation[];
}

// Comprehensive catalog of clouds, platforms, frameworks, databases, and enterprise tools
// that LLMs frequently hallucinate onto resumes when tailoring to a JD.
const TRACKED_TECH_CATALOG: string[] = [
  // Cloud & AWS / Azure / GCP specific services
  'AWS', 'Amazon Web Services', 'EC2', 'ECS', 'EKS', 'Lambda', 'S3', 'RDS', 'DynamoDB',
  'CloudFormation', 'CodePipeline', 'CloudWatch', 'SageMaker', 'Route 53', 'SQS', 'SNS',
  'Azure', 'Azure DevOps', 'AKS', 'Azure Functions', 'Azure CLI',
  'GCP', 'Google Cloud', 'Google Cloud Platform', 'BigQuery', 'Vertex AI', 'Cloud Run',
  // DevOps / IaC / Observability
  'Terraform', 'Ansible', 'Pulumi', 'Helm', 'Kubernetes', 'Docker', 'Jenkins', 'CircleCI',
  'GitLab CI', 'GitHub Actions', 'ArgoCD', 'Datadog', 'Prometheus', 'Grafana', 'Splunk',
  'New Relic', 'ELK', 'Elasticsearch', 'Kibana', 'OpenTelemetry', 'Sentry',
  // Enterprise & BI Platforms
  'SharePoint', 'Power BI', 'Power Apps', 'Power Automate', 'Microsoft 365', 'Dynamics 365',
  'Salesforce', 'ServiceNow', 'SAP', 'Workday', 'Tableau', 'Looker', 'Snowflake', 'Databricks',
  'Airflow', 'dbt', 'Kafka', 'RabbitMQ', 'Spark', 'Hadoop', 'Redshift', 'Flink',
  // Languages / Frameworks / DBs
  'Rust', 'Go', 'Golang', 'Ruby', 'Rails', 'PHP', 'Laravel', 'Java', 'Spring Boot', 'Kotlin',
  'Swift', 'Scala', 'Elixir', 'Angular', 'Vue', 'Svelte', 'Django', 'GraphQL', 'gRPC',
  'MongoDB', 'Cassandra', 'Oracle', 'MySQL', 'SQL Server', 'Redis', 'Neo4j', 'PostgreSQL',
  'PyTorch', 'TensorFlow', 'Keras', 'scikit-learn', 'Hugging Face', 'LangChain', 'Flutter',
  'React', 'Next.js', 'Node.js', 'Express', 'Flask', 'FastAPI', '.NET', 'C#', 'C++',
  'Firebase', 'Supabase', 'ChromaDB', 'SQLite', 'Avalonia UI', 'Tailwind CSS',
];

// High-claim operational / leadership / compliance phrases that LLMs love to invent
// when trying to match a DevOps/Senior JD. Blocked in 'strict' mode if absent from original bullet.
const STRICT_SCOPE_CLAIMS: string[] = [
  'rollback procedures',
  'rollback strategy',
  'release traceability',
  'deployment checks',
  'disaster recovery',
  'zero-downtime',
  'zero downtime',
  'high availability',
  'fault-tolerant',
  'enterprise-wide',
  'led a team of',
  'managed a team of',
  'mentored junior',
  'hipaa',
  'soc 2',
  'soc2',
  'iso 27001',
  'pci-dss',
  'gdpr compliance',
  'production sla',
  'on-call rotation',
  'infrastructure as code',
  'iac',
  'blue-green deployment',
  'canary deployment',
  'penetration testing',
  'erp',
  'crm',
  'fleet management',
];

// Boastful / inflated self-labels and parroted JD experience-range phrases
// that should never appear in a candidate's Summary unless already in their original Summary.
const BOASTFUL_SUMMARY_LABELS: string[] = [
  'specialist',
  'expert',
  'guru',
  'ninja',
  'rockstar',
  'visionary',
  'authority',
  'thought leader',
  'world-class',
  'seasoned',
  'veteran',
  'master of',
  '0-2 years experience',
  '0–2 years experience',
  '0-2 years of experience',
  '0–2 years of experience',
  '1-3 years experience',
  '1–3 years experience',
  '2-5 years experience',
  '2–5 years experience',
];

// Domain-specific JD outcomes that LLMs often parrot into Summaries even when the candidate
// has never worked in that industry. Blocked if absent from the candidate's entire base resume.
const UNVERIFIED_DOMAIN_PHRASES: string[] = [
  'lending decisions',
  'credit risk',
  'underwriting',
  'loan origination',
  'fraud detection',
  'trading strategies',
  'investment banking',
  'portfolio management',
  'clinical trials',
  'healthcare diagnostics',
  'supply chain',
  'inventory management',
  'fleet operations',
  'oil and gas',
  'autonomous vehicles',
  'robotic manipulators',
  'reproducible scientific workflows',
  'collaborated with scientists',
];
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(haystack: string, term: string): boolean {
  const escaped = escapeRegex(term.trim()).replace(/\s+/g, '\\s+');
  if (!escaped) return false;
  // Handle terms with symbols like C#, C++, .NET
  const startsWithWord = /^[a-z0-9]/i.test(term);
  const endsWithWord = /[a-z0-9]$/i.test(term);
  const prefix = startsWithWord ? '(?:^|[^a-z0-9_])' : '(?:^|\\s|[(/,:;])';
  const suffix = endsWithWord ? '(?=$|[^a-z0-9_])' : '(?=$|\\s|[)/,.;:])';
  return new RegExp(`${prefix}${escaped}${suffix}`, 'i').test(haystack);
}

function buildBaseCorpus(sections: ResumeSections): string {
  return [
    sections.summary ?? '',
    ...(sections.skills ?? []),
    ...(sections.certifications ?? []),
    ...(sections.experience ?? []).flatMap((e) => [e.company, e.role, ...(e.bullets ?? [])]),
    ...(sections.projects ?? []).flatMap((p) => [
      p.name,
      p.description,
      ...(p.technologies ?? []),
    ]),
    ...(sections.education ?? []).flatMap((ed) => [ed.institution, ed.degree, ed.field ?? '']),
  ].join('\n');
}

export function extractTruthfulnessInventory(params: {
  baseSections: ResumeSections;
  job?: JobPosting;
  competencyNotes?: Record<string, string>;
  neverClaimTerms?: string[];
}): TruthfulnessInventory {
  const { baseSections, job, competencyNotes, neverClaimTerms = [] } = params;
  const notesText = Object.values(competencyNotes ?? {}).join(' ');
  const baseCorpus = `${buildBaseCorpus(baseSections)}\n${notesText}`;
  const baseCorpusLower = baseCorpus.toLowerCase();

  const normalizedNeverClaim = neverClaimTerms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const neverClaimLower = new Set(normalizedNeverClaim.map((t) => t.toLowerCase()));

  const allowedTech = new Set<string>();
  for (const tech of TRACKED_TECH_CATALOG) {
    if (neverClaimLower.has(tech.toLowerCase())) continue;
    if (containsWholeTerm(baseCorpus, tech)) {
      allowedTech.add(tech.toLowerCase());
    }
  }
  for (const skill of baseSections.skills ?? []) {
    const trimmed = skill.trim();
    if (trimmed && !neverClaimLower.has(trimmed.toLowerCase())) {
      allowedTech.add(trimmed.toLowerCase());
    }
  }

  // Compute forbidden tech that shows up in the JD (or is explicitly banned) but is NOT in base resume
  const jdCorpus = job
    ? [
        job.title,
        job.description,
        ...(job.requiredSkills ?? []),
        ...(job.preferredSkills ?? []),
        ...(job.structuredDetails?.responsibilities ?? []),
        ...(job.structuredDetails?.qualificationsRequired ?? []),
        ...(job.structuredDetails?.qualificationsPreferred ?? []),
      ].join('\n')
    : '';

  const forbiddenSet = new Map<string, string>();
  for (const term of normalizedNeverClaim) {
    forbiddenSet.set(term.toLowerCase(), term);
  }
  for (const tech of TRACKED_TECH_CATALOG) {
    const lower = tech.toLowerCase();
    if (allowedTech.has(lower)) continue;
    if (jdCorpus && containsWholeTerm(jdCorpus, tech)) {
      forbiddenSet.set(lower, tech);
    }
  }

  return {
    allowedTech,
    forbiddenTech: Array.from(forbiddenSet.values()),
    neverClaimTerms: normalizedNeverClaim,
    baseCorpusLower,
  };
}

function extractMetrics(text: string): Set<string> {
  // Match percentages, multipliers, latency/durations, dollar figures, and counts (e.g., 20%, 4x, 200+, 1,000+, sub-200ms, $50k)
  // Ignore 4-digit years (2020-2030) so date references aren't confused with metrics.
  const matches =
    text.match(/(?:\$\d+(?:[.,]\d+)?[kKmMbB]?|\b\d{1,3}(?:,\d{3})+\+?|\b\d+(?:[.,]\d+)?(?:%|\+|(?:x|ms|s|k|K|M)\b))/g) ??
    [];
  const out = new Set<string>();
  for (const m of matches) {
    const norm = m.toLowerCase().trim();
    if (/^20[123]\d$/.test(norm)) continue;
    out.add(norm);
  }
  return out;
}

export function buildGroundingPromptBlock(
  inventory: TruthfulnessInventory,
  strictness: TruthfulnessStrictness,
): string {
  const verifiedList = Array.from(inventory.allowedTech).slice(0, 35).join(', ');
  const forbiddenList = inventory.forbiddenTech.slice(0, 25).join(', ');

  const lines: string[] = [
    `TRUTHFULNESS MODE: ${strictness === 'strict' ? 'STRICT (ZERO EXAGGERATION)' : 'BALANCED (TRUTHFUL REFRAMING)'}`,
    `VERIFIED CANDIDATE STACK (allowed if relevant): ${verifiedList || 'only tools already in the original bullet'}`,
  ];

  if (forbiddenList) {
    lines.push(
      `FORBIDDEN TECH/TOOLS (NOT on candidate resume — NEVER mention or substitute): ${forbiddenList}`,
    );
  }

  lines.push(
    '- NEVER add any cloud provider, platform, language, or tool (such as AWS, Terraform, SharePoint, etc.) that is not in the original bullet or verified stack.',
    '- NEVER invent new numbers, percentages, user counts, or alter existing metrics.',
    '- NEVER use boastful or inflated self-titles (like "specialist", "expert", "guru", "seasoned", "veteran") or copy JD experience ranges (like "0-2 years experience").',
    '- NEVER parrot JD industry outcomes you have not done (e.g., "improve lending decisions"); stay strictly anchored to the candidate\'s real projects, research, and metrics.',
  );

  if (strictness === 'strict') {
    lines.push(
      '- STRICT RULE: Do NOT add operational/process claims not already supported by the original bullet (e.g., do NOT invent "rollback procedures", "release traceability", "deployment checks", "disaster recovery", "zero-downtime", or compliance certifications). Only tighten phrasing, action verbs, and clarity.',
    );
  } else {
    lines.push(
      '- BALANCED RULE: You may reframe existing real work using general JD terminology, but every named technology, platform, and metric MUST remain 100% factual to the original bullet.',
    );
  }

  return lines.join('\n');
}

export function verifyRewriteTruthfulness(params: {
  originalText: string;
  rewrittenText: string;
  inventory: TruthfulnessInventory;
  strictness: TruthfulnessStrictness;
  userNote?: string;
  isSummary?: boolean;
}): TruthfulnessCheckResult {
  const {
    originalText,
    rewrittenText,
    inventory,
    strictness,
    userNote = '',
    isSummary = false,
  } = params;
  const violations: TruthfulnessViolation[] = [];
  const allowedSourceText = `${originalText}\n${userNote}`;

  // 1. Check all tracked tech/clouds/platforms + user neverClaimTerms
  const termsToCheck = Array.from(
    new Set([...TRACKED_TECH_CATALOG, ...inventory.neverClaimTerms]),
  );
  const flaggedTechLower = new Set<string>();

  for (const term of termsToCheck) {
    const lower = term.toLowerCase();
    if (flaggedTechLower.has(lower)) continue;
    if (!containsWholeTerm(rewrittenText, term)) continue;

    // Hard-ban if in neverClaimTerms
    if (inventory.neverClaimTerms.some((n) => n.toLowerCase() === lower)) {
      flaggedTechLower.add(lower);
      violations.push({
        type: 'unverified_tech',
        term,
        detail: `"${term}" is on your Never Claim list.`,
      });
      continue;
    }

    // Allowed if already in the original bullet or user note
    if (containsWholeTerm(allowedSourceText, term)) continue;

    // In strict mode, even tools from other resume sections shouldn't be randomly grafted into an unrelated employer bullet;
    // in balanced mode, allow verified resume tools ONLY if they weren't absent from the base resume.
    if (!inventory.allowedTech.has(lower)) {
      flaggedTechLower.add(lower);
      violations.push({
        type: 'unverified_tech',
        term,
        detail: `"${term}" is not on your base resume.`,
      });
    } else if (strictness === 'strict') {
      // In strict mode, don't inject a cloud provider or major platform onto a bullet that didn't use it
      const cloudOrPlatform =
        /^(aws|azure|azure devops|gcp|google cloud|firebase|supabase|kubernetes|docker|neo4j|flutter|react|next\.js|pytorch|langchain)$/i.test(
          term,
        );
      if (cloudOrPlatform) {
        flaggedTechLower.add(lower);
        violations.push({
          type: 'unverified_tech',
          term,
          detail: `Strict mode blocked adding "${term}" to a bullet where it wasn't originally mentioned.`,
        });
      }
    }
  }

  // 2. Check for invented or mutated metrics
  const origMetrics = extractMetrics(allowedSourceText);
  const baseResumeMetrics = isSummary ? extractMetrics(inventory.baseCorpusLower) : new Set<string>();
  const newMetrics = extractMetrics(rewrittenText);
  for (const m of newMetrics) {
    if (!origMetrics.has(m) && !(isSummary && baseResumeMetrics.has(m))) {
      violations.push({
        type: 'invented_metric',
        term: m,
        detail: `Metric "${m}" did not appear in the original ${isSummary ? 'resume' : 'bullet'}.`,
      });
    }
  }

  // 3. In strict mode, block newly invented operational/scope claims (like "rollback procedures", "release traceability")
  if (strictness === 'strict') {
    for (const claim of STRICT_SCOPE_CLAIMS) {
      if (
        containsWholeTerm(rewrittenText, claim) &&
        !containsWholeTerm(allowedSourceText, claim)
      ) {
        violations.push({
          type: 'scope_inflation',
          term: claim,
          detail: `Strict mode blocked unverified claim "${claim}" not present in the original bullet.`,
        });
      }
    }
  }

  // 4. Summary-specific anti-boasting, anti-JD-parroting, and real-evidence anchor checks
  if (isSummary) {
    for (const label of BOASTFUL_SUMMARY_LABELS) {
      if (
        containsWholeTerm(rewrittenText, label) &&
        !containsWholeTerm(allowedSourceText, label)
      ) {
        violations.push({
          type: 'boastful_title',
          term: label,
          detail: `Avoid boastful or parroted label "${label}" in Summary.`,
        });
      }
    }

    for (const domainPhrase of UNVERIFIED_DOMAIN_PHRASES) {
      if (
        containsWholeTerm(rewrittenText, domainPhrase) &&
        !containsWholeTerm(inventory.baseCorpusLower, domainPhrase) &&
        !containsWholeTerm(userNote, domainPhrase)
      ) {
        violations.push({
          type: 'jd_parroting',
          term: domainPhrase,
          detail: `Blocked parroted JD domain claim "${domainPhrase}" not found on your base resume.`,
        });
      }
    }

    // Ensure the summary stays anchored to real resume facts/metrics instead of replacing them with generic JD copy
    const origMetricsForSummary = extractMetrics(originalText);
    const baseMetrics = extractMetrics(inventory.baseCorpusLower);
    const rewrittenMetrics = extractMetrics(rewrittenText);
    const preservedMetricCount = Array.from(rewrittenMetrics).filter(
      (m) => origMetricsForSummary.has(m) || baseMetrics.has(m),
    ).length;

    // If the candidate's original summary had real metrics (e.g. 15%, 20%, 10,000) and the rewrite dropped ALL of them, flag it
    if (origMetricsForSummary.size >= 1 && preservedMetricCount === 0) {
      violations.push({
        type: 'missing_resume_evidence',
        term: 'dropped real metrics',
        detail:
          'Summary dropped all real quantified achievements from your resume and replaced them with generic JD phrasing.',
      });
    }
  }

  // 5. Excessive length bloat check (prevents AI from padding bullets with JD fluff)
  const maxAllowedLen =
    strictness === 'strict'
      ? Math.max(originalText.length * 1.3 + 25, 160)
      : Math.max(originalText.length * 1.55 + 40, 200);
  if (rewrittenText.length > maxAllowedLen && !userNote) {
    violations.push({
      type: 'excessive_bloat',
      term: `${rewrittenText.length} chars`,
      detail: `Rewritten bullet grew too long (${rewrittenText.length} vs ${originalText.length} chars).`,
    });
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}
