import type {
  ApplicationStatus,
  JobSource,
  MasterResume,
  ResumeSectionKey,
  ResumeSections,
  StoreData,
  TailoredResume,
  UserProfile,
} from './types.js';

export const JOB_SOURCES: readonly JobSource[] = [
  'glassdoor',
  'indeed',
  'linkedin',
  'jobright',
  'manual',
] as const;

export const DEFAULT_DISCOVERY_SOURCES: readonly JobSource[] = [
  'glassdoor',
  'indeed',
  'linkedin',
  'jobright',
] as const;

export const APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  'Saved',
  'Applied',
  'Interviewing',
  'Rejected',
] as const;

export const RESUME_SECTION_KEYS: readonly ResumeSectionKey[] = [
  'summary',
  'skills',
  'experience',
  'education',
  'projects',
  'certifications',
] as const;

export const SKILL_ALIASES: Record<string, string> = {
  ts: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  javascript: 'javascript',
  ecmascript: 'javascript',
  node: 'node.js',
  nodejs: 'node.js',
  'node.js': 'node.js',
  postgres: 'postgresql',
  postgresql: 'postgresql',
  k8s: 'kubernetes',
  kubernetes: 'kubernetes',
  reactjs: 'react',
  'react.js': 'react',
  react: 'react',
  nextjs: 'next.js',
  'next.js': 'next.js',
  vuejs: 'vue',
  'vue.js': 'vue',
  vue: 'vue',
  py: 'python',
  python: 'python',
  'amazon web services': 'aws',
  aws: 'aws',
  'google cloud': 'gcp',
  'google cloud platform': 'gcp',
  gcp: 'gcp',
  azure: 'azure',
  docker: 'docker',
  graphql: 'graphql',
  rest: 'rest api',
  'rest api': 'rest api',
  restful: 'rest api',
  express: 'express',
  expressjs: 'express',
  'express.js': 'express',
  tailwind: 'tailwindcss',
  tailwindcss: 'tailwindcss',
  'ci/cd': 'ci/cd',
  cicd: 'ci/cd',
  'c#': 'csharp',
  csharp: 'csharp',
  'c++': 'cpp',
  cpp: 'cpp',
  golang: 'go',
  go: 'go',
  sql: 'sql',
  nosql: 'nosql',
  mongo: 'mongodb',
  mongodb: 'mongodb',
  redis: 'redis',
  kafka: 'kafka',
  terraform: 'terraform',
  playwright: 'playwright',
  vitest: 'vitest',
  jest: 'jest',
  html: 'html',
  html5: 'html',
  css: 'css',
  css3: 'css',
  git: 'git',
  linux: 'linux',
  java: 'java',
  rust: 'rust',
  llm: 'llm',
  llms: 'llm',
  ollama: 'ollama',
  ai: 'ai',
  ml: 'machine learning',
  'machine learning': 'machine learning',
  microservices: 'microservices',
  agile: 'agile',
};

export const CURATED_KEYWORDS: readonly string[] = [
  'typescript',
  'javascript',
  'react',
  'next.js',
  'vue',
  'node.js',
  'express',
  'python',
  'go',
  'java',
  'rust',
  'sql',
  'postgresql',
  'mongodb',
  'redis',
  'graphql',
  'rest api',
  'docker',
  'kubernetes',
  'aws',
  'gcp',
  'azure',
  'terraform',
  'ci/cd',
  'playwright',
  'vitest',
  'jest',
  'git',
  'linux',
  'microservices',
  'kafka',
  'tailwindcss',
  // Finance, Accounting & Actuarial
  'financial modeling',
  'valuation',
  'dcf',
  'fp&a',
  'gaap',
  'ifrs',
  'cfa',
  'cpa',
  'bloomberg',
  'factset',
  'capital iq',
  'quickbooks',
  'sap',
  'netsuite',
  'risk management',
  'portfolio management',
  'budgeting',
  'forecasting',
  'auditing',
  'accounting',
  'actuarial',
  'underwriting',
  'excel',
  'vba',
  'power bi',
  'tableau',
  // Business, Consulting, Operations & Marketing
  'business analysis',
  'stakeholder management',
  'project management',
  'product management',
  'supply chain',
  'operations',
  'consulting',
  'salesforce',
  'hubspot',
  'servicenow',
  'seo',
  'google analytics',
  'digital marketing',
  'html',
  'css',
  'llm',
  'machine learning',
  'agile',
] as const;

export function normalizeSkillToken(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return SKILL_ALIASES[cleaned] ?? cleaned;
}

export function renderResumeText(sections: ResumeSections, title?: string): string {
  const lines: string[] = [];

  if (title && title.trim()) {
    lines.push(title.trim());
    lines.push('='.repeat(Math.min(title.trim().length, 60)));
    lines.push('');
  }

  if (sections.summary?.trim()) {
    lines.push('SUMMARY');
    lines.push(sections.summary.trim());
    lines.push('');
  }

  if (sections.skills && sections.skills.length > 0) {
    lines.push('SKILLS');
    lines.push(sections.skills.map((s) => s.trim()).filter(Boolean).join(', '));
    lines.push('');
  }

  if (sections.experience && sections.experience.length > 0) {
    lines.push('EXPERIENCE');
    for (const exp of sections.experience) {
      const header = [exp.role, exp.company].filter(Boolean).join(' — ');
      const dates = [exp.startDate, exp.endDate].filter(Boolean).join(' - ');
      const loc = exp.location ? ` | ${exp.location}` : '';
      lines.push(`${header}${dates ? ` (${dates})` : ''}${loc}`);
      for (const bullet of exp.bullets ?? []) {
        if (bullet.trim()) {
          lines.push(`  • ${bullet.trim()}`);
        }
      }
      lines.push('');
    }
  }

  if (sections.projects && sections.projects.length > 0) {
    lines.push('PROJECTS');
    for (const proj of sections.projects) {
      const tech = proj.technologies?.length ? ` [${proj.technologies.join(', ')}]` : '';
      const url = proj.url ? ` (${proj.url})` : '';
      lines.push(`${proj.name}${tech}${url}`);
      if (proj.description?.trim()) {
        lines.push(`  ${proj.description.trim()}`);
      }
      lines.push('');
    }
  }

  if (sections.education && sections.education.length > 0) {
    lines.push('EDUCATION');
    for (const edu of sections.education) {
      const deg = [edu.degree, edu.field].filter(Boolean).join(' in ');
      const gpa = edu.gpa ? `, GPA: ${edu.gpa}` : '';
      lines.push(`${edu.institution} — ${deg} (${edu.graduationDate}${gpa})`);
    }
    lines.push('');
  }

  if (sections.certifications && sections.certifications.length > 0) {
    lines.push('CERTIFICATIONS');
    for (const cert of sections.certifications) {
      if (cert.trim()) {
        lines.push(`  • ${cert.trim()}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

export interface SkillCategoryRule {
  label: string;
  re: RegExp;
}

export const SKILL_CATEGORY_RULES: SkillCategoryRule[] = [
  {
    label: 'Languages',
    re: /^(c|c#|csharp|c\/c\+\+|c\+\+|cpp|c\+\+\/cpp|c\/cpp|c\+\+\s*\(cpp\)|typescript|javascript|js|ts|python|sql(?:\s*\([^)]+\))?|nosql|t-sql|pl\/sql|html5?\/css3?|html5?|css3?|r|java|go|golang|rust|dart|bash|shell|powershell|swift|kotlin|scala|ruby|php|perl|matlab|objective-c|elixir|haskell|lua|assembly|solidity|vba)$/i,
  },
  {
    label: 'Frontend',
    re: /\b(react|react\.js|react native|next\.js|nextjs|vue|vue\.js|nuxt|angular|svelte|redux|zustand|tailwind|tailwind css|material-ui|mui|avalonia|flutter|bootstrap|chakra ui|radix|storybook|vite|webpack|sass|scss|three\.js|webgl|swiftui|jetpack compose|ui\/ux|ux\/ui|ux design|ui design|accessibility|wcag|responsive design|frontend|front-end)\b/i,
  },
  {
    label: 'Backend',
    re: /(\.net|asp\.net|node\.js|nodejs|express|flask|fastapi|django|spring|spring boot|rails|ruby on rails|laravel|nestjs|oauth|jwt|rabbitmq|kafka|celery|api gateway|websocket|websockets|rest|rest api|rest apis|restful|graphql|grpc|soap|openapi|swagger|microservices|cryptography|aes-gcm|secrets management|nginx|apache|prisma|drizzle|sequelize|hibernate|auth0|sso|saml|oidc|rbac|iam|backend|back-end)/i,
  },
  {
    label: 'Cloud & Tools',
    re: /\b(git|github(?!\s+copilot)|gitlab|github actions|gitlab ci|docker|kubernetes|k8s|helm|terraform|ansible|pulumi|jenkins|circleci|argocd|azure|azure devops|azure cli|google cloud|gcp|aws|amazon web services|ec2|ecs|eks|s3|lambda|cloudformation|cloudwatch|firebase|supabase|vercel|netlify|cloudflare|datadog|prometheus|grafana|splunk|new relic|sentry|opentelemetry|vs code|visual studio|jira|confluence|figma|postman|power bi|power query|power apps|power automate|tableau|looker|excel|spreadsheet management|sharepoint|microsoft 365|burp suite|nmap|nessus|metasploit|cobalt strike|windows administration)\b/i,
  },
  {
    label: 'Databases',
    re: /\b(neo4j|redis|postgres|postgresql|mysql|mariadb|mongodb|sqlite|oracle|sql server|mssql|dynamodb|cassandra|clickhouse|chromadb|snowflake|bigquery|redshift|elasticsearch|opensearch|pinecone|weaviate|qdrant|milvus|firestore|dax|large dataset management|database|databases|rdbms|graph databases?)\b/i,
  },
  {
    label: 'DevOps & AI/ML',
    re: /\b(ci\/cd|devops|linux|unix|posix|testing|unit testing|integration testing|tdd|test-driven development|pytest|jest|vitest|playwright|cypress|qa|quality assurance|langchain|langgraph|llamaindex|numpy|pandas|scipy|pytorch|tensorflow|keras|scikit-learn|scikit|xgboost|lightgbm|hugging face|openai|ollama|machine learning|deep learning|reinforcement learning|applied machine learning|ai|ai algorithms|nlp|natural language processing|llm|llms|rag|computer vision|time series|time-series|statistics|statistical methods|hypothesis testing|experiment design|scientific metrics analysis|metric definition|supervised learning|regression|predictive modeling|forecasting|model evaluation|feature engineering|data analysis|data science|a\/b testing|mlops|mlflow|cuda|robotics|robotic manipulators|performance optimization|networking|tcp\/ip|copilot|github copilot|google antigravity|scripting|automation)\b/i,
  },
  {
    label: 'Data Engineering',
    re: /\b(data engineering|data processing|data pipelines?|data modeling|data integration|data warehousing|etl|elt|dbt|airflow|apache airflow|spark|apache spark|hadoop|databricks)\b/i,
  },
  {
    label: 'Core Concepts',
    re: /\b(data structures|object-oriented programming|oop|system design|software design patterns?|design patterns?|algorithms|distributed systems|scalability|api development|api security|software design)\b/i,
  },
  {
    label: 'Methodologies',
    re: /\b(agile|agile\/scrum|scrum|kanban|sdlc|software development life cycle(?:\s*\(sdlc\))?|code reviews?|ai-generated code review|software development)\b/i,
  },
  {
    label: 'Finance & Accounting',
    re: /\b(financial modeling|valuation|dcf|discounted cash flow|fp&a|gaap|ifrs|cfa|cpa|bloomberg|factset|capital iq|quickbooks|sap|netsuite|risk management|portfolio management|budgeting|auditing|tax|fixed income|derivatives|equities|m&a|mergers & acquisitions|actuarial|underwriting|accounting|corporate finance|financial analysis|financial reporting|vba)\b/i,
  },
  {
    label: 'Business & Strategy',
    re: /\b(business analysis|stakeholder management|market research|project management|product management|pmp|six sigma|lean|supply chain|operations|strategy|consulting|crm|salesforce|hubspot|erp|servicenow|kpi reporting|pricing|procurement|vendor management)\b/i,
  },
  {
    label: 'Marketing & Design',
    re: /\b(seo|sem|google analytics|content strategy|copywriting|brand management|social media|paid media|digital marketing|email marketing|adobe creative suite|photoshop|illustrator|indesign|canva)\b/i,
  },
];

export interface OnboardingRoleGroup {
  category: string;
  roles: string[];
}

export const ONBOARDING_ROLE_OPTIONS: OnboardingRoleGroup[] = [
  {
    category: 'Tech & Data',
    roles: [
      'Software Engineer',
      'Full-Stack Developer',
      'Frontend Developer',
      'Backend Engineer',
      'Data Scientist',
      'Data Engineer',
      'Data Analyst',
      'AI / ML Engineer',
      'DevOps / Cloud Engineer',
      'Cybersecurity Analyst',
      'Product Manager',
    ],
  },
  {
    category: 'Finance & Accounting',
    roles: [
      'Financial Analyst',
      'Investment Banking Analyst',
      'Actuarial Analyst',
      'Accountant / CPA',
      'Risk Analyst',
      'FP&A Analyst',
      'Quantitative Analyst',
      'Audit / Tax Associate',
    ],
  },
  {
    category: 'Business & Consulting',
    roles: [
      'Business Analyst',
      'Management Consultant',
      'Digital Solutions Analyst',
      'Operations Analyst',
      'Supply Chain Analyst',
      'Project Manager',
      'Strategy Analyst',
    ],
  },
  {
    category: 'Marketing, Design & People',
    roles: [
      'Marketing Analyst',
      'Digital Marketing Specialist',
      'Product Designer (UX/UI)',
      'Sales / Account Executive',
      'Healthcare Analyst',
      'HR / People Operations',
    ],
  },
];

export interface RoleAutofillPreset {
  key: string;
  label: string;
  placeholder: string;
}

export function getRoleAutofillPresets(
  targetRoles?: string[],
  resumeSkills?: string[],
): RoleAutofillPreset[] {
  const joined = (targetRoles ?? []).join(' ').toLowerCase();
  const presets: RoleAutofillPreset[] = [];
  const seen = new Set<string>();
  const add = (key: string, label: string, placeholder: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    presets.push({ key, label, placeholder });
  };

  const isFinance =
    /\b(financ|account|cpa|cfa|actuar|bank|audit|tax|fp&a|risk|quant|wealth|treasury|credit|underwrit)/i.test(
      joined,
    );
  const isBusiness =
    /\b(business|consult|operat|supply chain|project manager|strategy|solution|product manager)/i.test(
      joined,
    );
  const isMarketing =
    /\b(market|seo|brand|content|design|ux|ui|sales|account executive|growth|hr|people|recruit)/i.test(
      joined,
    );
  const isTech =
    /\b(software|developer|engineer|data scien|data eng|data analyst|ml|ai\b|devops|cloud|cyber|full-stack|frontend|backend)/i.test(
      joined,
    );

  if (isFinance) {
    add('financial modeling', 'Financial Modeling experience (years, optional)', 'e.g. 3');
    add('excel', 'Excel / VBA experience (years, optional)', 'e.g. 4');
    add('accounting', 'Accounting / GAAP / IFRS experience (years, optional)', 'e.g. 2');
    add('risk analysis', 'Risk / Forecasting / Valuation experience (years, optional)', 'e.g. 2');
  }
  if (isBusiness && !isTech) {
    add('business analysis', 'Business Analysis experience (years, optional)', 'e.g. 3');
    add('stakeholder management', 'Stakeholder / Client Management experience (years, optional)', 'e.g. 2');
    add('excel', 'Excel / Power BI / Reporting experience (years, optional)', 'e.g. 3');
    add('project management', 'Project / Operations Management experience (years, optional)', 'e.g. 2');
  }
  if (isMarketing) {
    add('digital marketing', 'Digital Marketing / SEO / Campaigns experience (years, optional)', 'e.g. 3');
    add('analytics', 'Marketing / Web Analytics experience (years, optional)', 'e.g. 2');
    add('crm', 'CRM / Sales Tools (Salesforce, HubSpot) experience (years, optional)', 'e.g. 2');
  }
  if (isTech) {
    add('software development', 'Software Development experience (years, optional)', 'e.g. 3');
    add('python', 'Python experience (years, optional)', 'e.g. 3');
    add('sql', 'SQL / Databases experience (years, optional)', 'e.g. 2');
    add('cloud', 'Cloud / CI/CD experience (years, optional)', 'e.g. 2');
  }

  // Fallback for general / skipped onboarding: build from user's own top resume skills or neutral prompts
  if (presets.length === 0) {
    const topSkills = (resumeSkills ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 4);
    if (topSkills.length > 0) {
      for (const skill of topSkills) {
        add(skill.toLowerCase(), `${skill} experience (years, optional)`, 'e.g. 2');
      }
    } else {
      add('industry experience', 'Relevant Industry experience (years, optional)', 'e.g. 3');
      add('excel', 'Excel / Data Analysis experience (years, optional)', 'e.g. 3');
      add('project management', 'Project / Team Leadership experience (years, optional)', 'e.g. 2');
    }
  }

  return presets.slice(0, 6);
}

export function categorizeSkill(skill: string): string {
  const cleaned = skill.trim();
  if (!cleaned) return 'Other';
  const match = SKILL_CATEGORY_RULES.find((rule) => rule.re.test(cleaned));
  return match ? match.label : 'Other';
}

export function groupSkillsByCategory(
  skills: string[],
): Array<{ label: string; items: string[] }> {
  const buckets = new Map<string, string[]>();
  const other: string[] = [];
  const seen = new Set<string>();

  for (const raw of skills) {
    const s = raw.trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const cat = categorizeSkill(s);
    if (cat === 'Other') {
      other.push(s);
    } else {
      const arr = buckets.get(cat) ?? [];
      arr.push(s);
      buckets.set(cat, arr);
    }
  }

  const result: Array<{ label: string; items: string[] }> = [];
  for (const rule of SKILL_CATEGORY_RULES) {
    const items = buckets.get(rule.label);
    if (items && items.length > 0) {
      result.push({ label: rule.label, items });
    }
  }
  if (other.length > 0) {
    result.push({ label: 'Other', items: other });
  }
  return result;
}

export function formatKeywordLabel(raw: string): string {
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  if (/^(c#|c\+\+|c\/c\+\+|\.net|node\.js|next\.js|vue\.js|react\.js|postgresql|mysql|mongodb|chromadb|fastapi|pytorch|tensorflow|langchain|github|gitlab|devops|typescript|javascript|graphql|websockets?|oauth|power\s*bi|servicenow|salesforce|snowflake|bigquery|dynamodb|databricks|kubernetes|tailwind\s*css|material-ui|avalonia\s*ui|html5\/css3)$/i.test(trimmed)) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  if (trimmed.length <= 6 && trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed)) {
    return trimmed;
  }
  const acronymRe =
    /^(ai|ml|sql|nosql|aws|gcp|api|apis|rest|jwt|ci\/cd|nlp|llm|llms|rag|etl|elt|etl\/elt|ui|ux|ux\/ui|ui\/ux|tcp\/ip|qa|bi|sap|erp|scno|html|css|c#|c\+\+|c\/c\+\+|\.net|ios)$/i;
  return trimmed
    .split(' ')
    .map((word, idx) => {
      if (acronymRe.test(word)) return word.toUpperCase();
      if (idx === 0) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      return word.toLowerCase();
    })
    .join(' ');
}

export function dedupeKeywords(items: string[]): string[] {
  const map = new Map<string, string>();
  for (const raw of items) {
    const formatted = formatKeywordLabel(raw);
    if (!formatted || formatted.length < 2) continue;
    const key = formatted.toLowerCase();
    if (!map.has(key)) {
      map.set(key, formatted);
    }
  }
  return Array.from(map.values());
}

export function sanitizeFilename(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'resume';
}

export function cloneResumeSections(sections: ResumeSections): ResumeSections {
  return {
    summary: sections.summary,
    skills: [...(sections.skills ?? [])],
    ...(sections.skillCategories
      ? {
          skillCategories: sections.skillCategories.map((cat) => ({
            name: cat.name,
            items: [...(cat.items ?? [])],
          })),
        }
      : {}),
    experience: (sections.experience ?? []).map((item) => ({
      ...item,
      bullets: [...(item.bullets ?? [])],
    })),
    education: (sections.education ?? []).map((item) => ({
      ...item,
      ...(item.achievements ? { achievements: [...item.achievements] } : {}),
    })),
    projects: (sections.projects ?? []).map((item) => ({
      ...item,
      technologies: [...(item.technologies ?? [])],
    })),
    certifications: [...(sections.certifications ?? [])],
  };
}

export function createInitialTailoredResume(
  jobId: string,
  masterResume: MasterResume,
  now = new Date().toISOString(),
): TailoredResume {
  const sections = cloneResumeSections(masterResume);
  const rawText = renderResumeText(sections, masterResume.title);
  return {
    id: `tr_${jobId}`,
    jobId,
    version: 1,
    sections,
    rawText,
    versions: [
      {
        version: 1,
        savedAt: now,
        note: 'Initial copy from master resume',
        sections: cloneResumeSections(sections),
        rawText,
      },
    ],
    chatHistory: [],
    updatedAt: now,
  };
}

export function createDefaultProfile(now = new Date().toISOString()): UserProfile {
  return {
    fullName: 'Alex Jordan',
    firstName: 'Alex',
    lastName: 'Jordan',
    email: 'alex.jordan@example.com',
    phone: '555-014-8899',
    location: {
      city: 'San Francisco',
      state: 'CA',
      country: 'United States',
    },
    linkedinUrl: 'https://linkedin.com/in/alex-jordan-dev',
    githubUrl: 'https://github.com/alex-jordan-dev',
    portfolioUrl: 'https://alexjordan.dev',
    workAuthorization: 'Yes',
    requiresSponsorship: false,
    yearsOfExperience: 5,
    currentTitle: 'Senior Full Stack Engineer',
    currentCompany: 'CloudScale Systems',
    desiredSalary: '$165,000',
    noticePeriod: '2 weeks',
    willingToRelocate: true,
    customAnswers: {
      workAuthorization: 'Yes',
      requiresSponsorship: 'No',
    },
    updatedAt: now,
  };
}

export function createDefaultMasterResume(now = new Date().toISOString()): MasterResume {
  const sections: ResumeSections = {
    summary:
      'Full Stack Software Engineer with 5+ years of experience building scalable TypeScript, React, Node.js, PostgreSQL, and cloud-native web applications.',
    skills: [
      'TypeScript',
      'JavaScript',
      'React',
      'Node.js',
      'Express',
      'PostgreSQL',
      'Docker',
      'AWS',
      'REST API',
      'Playwright',
    ],
    experience: [
      {
        id: 'exp_1',
        company: 'CloudScale Systems',
        role: 'Senior Full Stack Engineer',
        location: 'San Francisco, CA',
        startDate: '2022-03',
        endDate: 'Present',
        bullets: [
          'Architected TypeScript and Node.js microservices handling 12M+ daily API requests with PostgreSQL and Redis.',
          'Built React dashboards and automated end-to-end verification pipelines with Playwright and Vitest.',
        ],
      },
      {
        id: 'exp_2',
        company: 'FinStream Labs',
        role: 'Software Engineer',
        location: 'Remote',
        startDate: '2020-01',
        endDate: '2022-02',
        bullets: [
          'Developed full-stack features using React, Express, and Docker deployed on AWS ECS.',
          'Improved API latency by 35% through PostgreSQL query optimization and caching.',
        ],
      },
    ],
    education: [
      {
        id: 'edu_1',
        institution: 'University of California, Berkeley',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDate: '2019',
      },
    ],
    projects: [
      {
        id: 'proj_1',
        name: 'Workflow Automator',
        description: 'Open-source developer productivity CLI and browser workflow assistant.',
        technologies: ['TypeScript', 'Node.js', 'React', 'Playwright'],
        url: 'https://github.com/alex-jordan-dev/workflow-automator',
      },
    ],
    certifications: ['AWS Certified Developer - Associate'],
  };

  const title = 'Alex Jordan — Software Engineer';
  return {
    id: 'master',
    title,
    ...sections,
    rawText: renderResumeText(sections, title),
    updatedAt: now,
  };
}

export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function createDefaultStoreData(now = new Date().toISOString()): StoreData {
  return {
    profile: createDefaultProfile(now),
    masterResume: createDefaultMasterResume(now),
    jobs: [],
    tailoredResumes: {},
    applications: {},
    settings: {},
    extensionSync: {
      lastSeenAt: null,
      lastEvent: null,
      activeJobId: null,
    },
  };
}
