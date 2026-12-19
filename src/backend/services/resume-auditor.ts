import { cloneResumeSections } from '../../shared/constants.js';
import type {
  JobPosting,
  MatchDimensions,
  ResumeAuditIssue,
  ResumeAuditReport,
  ResumeSections,
  ResumeStyleConfig,
} from '../../shared/types.js';
import { isHostOllamaUrl, withHostLlmSlot } from './llm-queue.js';
import { computeMatch } from './matcher.js';
import {
  buildGroundingPromptBlock,
  extractTruthfulnessInventory,
  verifyRewriteTruthfulness,
} from './truthfulness-guard.js';

const WEAK_OPENER_RE =
  /^(?:responsible for|worked on|worked with|helped(?: with| to)?|assisted(?: in| with)?|participated in|involved in|tasked with|duties included|handled|did|made)\b/i;

const METRIC_RE =
  /(?:\d+(?:\.\d+)?\s*%|(?:\$|CA\$|USD\s*)\s*\d+|\b\d+(?:,\d{3})+\+?|\b\d+\s*(?:x|ms|s|hrs?|hours?|days?|weeks?|months?|users?|clients?|records?|documents?|employees?|people|requests?|endpoints?|services?|models?|tests?|pages?)\b|\b(?:top\s*\d+|sub-\d+ms|\d+\+)\b)/i;

function cleanBulletText(raw: string): string {
  return raw
    .replace(/^(?:[-•▪▸–]+|\*(?!\*))\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getFirstVerb(raw: string): string {
  const clean = cleanBulletText(raw);
  const firstWord = clean.split(/\s+/)[0] ?? '';
  return firstWord.replace(/[^a-zA-Z]/g, '').toLowerCase();
}

function estimateResumePages(
  sections: ResumeSections,
  styleConfig?: Partial<ResumeStyleConfig>,
): number {
  const bodySize = styleConfig?.bodyTextSize ?? 8.2;
  const sideMargin = styleConfig?.sideMargin ?? 22;
  const topBottomMargin = styleConfig?.topBottomMargin ?? 22;

  const usableHeight = Math.max(400, 792 - topBottomMargin * 2);
  const charsPerLine = Math.max(70, Math.round(((612 - sideMargin * 2) / (bodySize * 0.46))));
  const lineHeight = bodySize * 1.24 + (styleConfig?.lineSpacing ?? 0.45);

  let totalLines = 3.5; // header + contact
  if (sections.summary?.trim()) {
    totalLines += 2 + Math.ceil(sections.summary.trim().length / charsPerLine);
  }
  if (sections.education?.length) {
    totalLines += 1.8 + sections.education.length * 2.4;
  }
  if (sections.experience?.length) {
    totalLines += 1.8;
    for (const exp of sections.experience) {
      totalLines += exp.url ? 2.4 : 1.5;
      for (const b of exp.bullets ?? []) {
        const clean = cleanBulletText(b);
        if (clean) totalLines += Math.ceil((clean.length + 3) / (charsPerLine - 2));
      }
    }
  }
  if (sections.projects?.length) {
    totalLines += 1.8;
    for (const proj of sections.projects) {
      totalLines += 1.5;
      const lines = (proj.description || '').split(/\r?\n/).map(cleanBulletText).filter(Boolean);
      for (const l of lines) {
        totalLines += Math.ceil((l.length + 3) / (charsPerLine - 2));
      }
    }
  }
  if (sections.skills?.length) {
    totalLines += 2 + Math.ceil(sections.skills.join(', ').length / charsPerLine) + 2;
  }
  if (sections.certifications?.length) {
    totalLines += 1.8 + Math.ceil(sections.certifications.length / 3) * 1.3;
  }

  const totalHeight = totalLines * lineHeight;
  return Number((totalHeight / usableHeight).toFixed(2));
}

function getTier(score: number): string {
  if (score >= 82) return 'STRONG MATCH';
  if (score >= 65) return 'GOOD MATCH';
  if (score >= 45) return 'FAIR MATCH';
  return 'NEEDS WORK';
}

export function auditResume(
  sections: ResumeSections,
  job?: JobPosting | null,
  styleConfig?: Partial<ResumeStyleConfig>,
): ResumeAuditReport {
  const issues: ResumeAuditIssue[] = [];
  const estimatedPages = estimateResumePages(sections, styleConfig);

  // 1. Summary checks
  const summaryText = (sections.summary ?? '').trim();
  if (!summaryText) {
    issues.push({
      id: 'summary_missing',
      severity: 'critical',
      category: 'summary',
      section: 'summary',
      title: 'Missing Professional Summary',
      detail: 'Add a concise 2–3 line summary aligned with your target role and top quantified impact.',
      canAiFix: true,
    });
  } else if (summaryText.length > 420) {
    issues.push({
      id: 'summary_too_long',
      severity: 'critical',
      category: 'summary',
      section: 'summary',
      title: 'Summary exceeds 3 lines',
      detail: `Summary is ${summaryText.length} characters (~${Math.ceil(summaryText.length / 115)} lines). Tighten to ≤ 3 lines for ATS scannability and 1-page fit.`,
      currentText: summaryText,
      canAiFix: true,
    });
  }

  // 2. Experience bullet checks (metrics, weak verbs, length, repeated openers)
  let totalBullets = 0;
  let bulletsWithMetrics = 0;

  for (const exp of sections.experience ?? []) {
    const label = `${exp.company || 'Experience'}${exp.role ? ` — ${exp.role}` : ''}`;
    let prevVerb = '';
    (exp.bullets ?? []).forEach((rawBullet, bIdx) => {
      const clean = cleanBulletText(rawBullet);
      if (!clean) return;
      totalBullets += 1;

      const hasMetric = METRIC_RE.test(clean);
      if (hasMetric) {
        bulletsWithMetrics += 1;
      } else {
        issues.push({
          id: `exp_metric_${exp.id}_${bIdx}`,
          severity: 'urgent',
          category: 'metrics',
          section: 'experience',
          entryId: exp.id,
          entryLabel: label,
          bulletIndex: bIdx,
          title: `Missing quantifiable metric (${exp.company || 'Experience'} #${bIdx + 1})`,
          detail: 'Add concrete impact (%, $, latency, throughput, users, or scale) so recruiters and ATS parsers rank this achievement higher.',
          currentText: rawBullet,
          canAiFix: true,
        });
      }

      if (WEAK_OPENER_RE.test(clean)) {
        issues.push({
          id: `exp_verb_${exp.id}_${bIdx}`,
          severity: 'critical',
          category: 'action-verb',
          section: 'experience',
          entryId: exp.id,
          entryLabel: label,
          bulletIndex: bIdx,
          title: `Weak/passive bullet opener (${exp.company || 'Experience'} #${bIdx + 1})`,
          detail: 'Replace passive phrasing ("Responsible for", "Worked on", "Helped") with a strong action verb (Architected, Engineered, Delivered, Optimized).',
          currentText: rawBullet,
          canAiFix: true,
        });
      }

      if (clean.length > 260) {
        issues.push({
          id: `exp_len_${exp.id}_${bIdx}`,
          severity: 'optional',
          category: 'length',
          section: 'experience',
          entryId: exp.id,
          entryLabel: label,
          bulletIndex: bIdx,
          title: `Bullet is overly long (${clean.length} chars) — ${exp.company || 'Experience'} #${bIdx + 1}`,
          detail: 'Tighten to 1–2 crisp lines (under 240 characters) to improve readability and keep the resume on 1 page.',
          currentText: rawBullet,
          canAiFix: true,
        });
      } else if (clean.length < 45) {
        issues.push({
          id: `exp_short_${exp.id}_${bIdx}`,
          severity: 'critical',
          category: 'length',
          section: 'experience',
          entryId: exp.id,
          entryLabel: label,
          bulletIndex: bIdx,
          title: `Bullet is too brief (${exp.company || 'Experience'} #${bIdx + 1})`,
          detail: 'Expand with the technologies used and measurable outcome.',
          currentText: rawBullet,
          canAiFix: true,
        });
      }

      const verb = getFirstVerb(clean);
      if (verb && verb === prevVerb) {
        issues.push({
          id: `exp_repeat_${exp.id}_${bIdx}`,
          severity: 'optional',
          category: 'action-verb',
          section: 'experience',
          entryId: exp.id,
          entryLabel: label,
          bulletIndex: bIdx,
          title: `Repeated action verb "${verb}" (${exp.company || 'Experience'} #${bIdx + 1})`,
          detail: 'Vary opening action verbs across consecutive bullets for stronger executive polish.',
          currentText: rawBullet,
          canAiFix: true,
        });
      }
      prevVerb = verb;
    });
  }

  // 3. Project bullet checks (supports rewriting project bullets directly!)
  for (const proj of sections.projects ?? []) {
    const lines = (proj.description || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let prevVerb = '';
    lines.forEach((rawLine, lIdx) => {
      const clean = cleanBulletText(rawLine);
      if (!clean) return;
      totalBullets += 1;

      const hasMetric = METRIC_RE.test(clean);
      if (hasMetric) {
        bulletsWithMetrics += 1;
      } else {
        issues.push({
          id: `proj_metric_${proj.id}_${lIdx}`,
          severity: 'urgent',
          category: 'metrics',
          section: 'projects',
          entryId: proj.id,
          entryLabel: proj.name || 'Project',
          bulletIndex: lIdx,
          title: `Missing quantifiable metric (${proj.name || 'Project'} #${lIdx + 1})`,
          detail: 'Quantify throughput, latency, memory reduction, user count, or dataset scale in this project bullet.',
          currentText: rawLine,
          canAiFix: true,
        });
      }

      if (WEAK_OPENER_RE.test(clean)) {
        issues.push({
          id: `proj_verb_${proj.id}_${lIdx}`,
          severity: 'critical',
          category: 'action-verb',
          section: 'projects',
          entryId: proj.id,
          entryLabel: proj.name || 'Project',
          bulletIndex: lIdx,
          title: `Weak opener in project bullet (${proj.name || 'Project'} #${lIdx + 1})`,
          detail: 'Start with a strong engineering verb (Architected, Built, Engineered, Optimized, Automated).',
          currentText: rawLine,
          canAiFix: true,
        });
      }

      if (clean.length > 260) {
        issues.push({
          id: `proj_len_${proj.id}_${lIdx}`,
          severity: 'optional',
          category: 'length',
          section: 'projects',
          entryId: proj.id,
          entryLabel: proj.name || 'Project',
          bulletIndex: lIdx,
          title: `Project bullet is long (${clean.length} chars) — ${proj.name || 'Project'} #${lIdx + 1}`,
          detail: 'Condense to 1–2 punchy lines to keep the layout crisp.',
          currentText: rawLine,
          canAiFix: true,
        });
      }

      const verb = getFirstVerb(clean);
      if (verb && verb === prevVerb) {
        issues.push({
          id: `proj_repeat_${proj.id}_${lIdx}`,
          severity: 'optional',
          category: 'action-verb',
          section: 'projects',
          entryId: proj.id,
          entryLabel: proj.name || 'Project',
          bulletIndex: lIdx,
          title: `Repeated opener "${verb}" (${proj.name || 'Project'} #${lIdx + 1})`,
          detail: 'Use a distinct action verb for this project bullet.',
          currentText: rawLine,
          canAiFix: true,
        });
      }
      prevVerb = verb;
    });
  }

  // 4. Page-budget formatting check
  if (estimatedPages > 1.08) {
    issues.push({
      id: 'format_page_overflow',
      severity: 'urgent',
      category: 'formatting',
      section: 'summary',
      title: `Estimated length ~${estimatedPages} pages (1-page overflow risk)`,
      detail: 'Tighten long bullets or adjust Spacing & Margin sliders in the Style tab to keep your resume strictly on 1 page.',
      canAiFix: false,
    });
  }

  // 5. Job-specific ATS alignment & dimension scoring
  let overallScore: number;
  let dimensions: MatchDimensions;

  if (job) {
    const match = computeMatch(sections, job);
    overallScore = match.score;
    dimensions = match.dimensions ?? {
      skills: match.score,
      experienceLevel: 80,
      educationMatch: 85,
      bulletAlignment: Math.round(match.keywordCoverage * 100),
      gaps: [],
    };

    if (match.missingSkills.length > 0) {
      issues.unshift({
        id: 'ats_missing_required_skills',
        severity: 'urgent',
        category: 'keyword-gap',
        section: 'skills',
        title: `Missing ${match.missingSkills.length} ATS skill${match.missingSkills.length === 1 ? '' : 's'} for ${job.title}`,
        detail: `Missing: ${match.missingSkills.slice(0, 8).join(', ')}. Use the ATS Missing Skills checkboxes above to add them to Skills and weave into Experience/Projects.`,
        canAiFix: false,
      });
    }

    if (dimensions.bulletAlignment < 55 && (sections.experience?.length || sections.projects?.length)) {
      issues.push({
        id: 'ats_low_bullet_alignment',
        severity: 'critical',
        category: 'alignment',
        section: 'experience',
        entryId: sections.experience?.[0]?.id,
        entryLabel: sections.experience?.[0]?.company || 'Experience',
        bulletIndex: 0,
        title: `Low Experience/Project bullet alignment (${dimensions.bulletAlignment}%)`,
        detail: 'Key terms from this job description appear rarely in your Experience & Project bullets. Weave core role skills directly into your bullet points.',
        currentText: sections.experience?.[0]?.bullets?.[0],
        canAiFix: Boolean(sections.experience?.[0]?.bullets?.[0]),
      });
    }
  } else {
    // Standalone Base Resume quality score (when editing in Resume Library)
    const metricRatio = totalBullets > 0 ? bulletsWithMetrics / totalBullets : 0;
    const skillsScore = Math.min(100, Math.round(((sections.skills?.length ?? 0) / 18) * 100));
    const expScore = Math.min(100, (sections.experience?.length ?? 0) * 28);
    const eduScore = (sections.education?.length ?? 0) > 0 ? 100 : 40;
    const bulletScore = Math.round(metricRatio * 100);
    overallScore = Math.max(
      0,
      Math.min(100, Math.round(0.35 * bulletScore + 0.25 * skillsScore + 0.25 * expScore + 0.15 * eduScore)),
    );
    const gaps: string[] = [];
    if (metricRatio < 0.75) {
      gaps.push(`${totalBullets - bulletsWithMetrics} of ${totalBullets} Experience/Project bullets lack quantifiable metrics.`);
    }
    if (estimatedPages > 1.08) {
      gaps.push(`Estimated ${estimatedPages} pages — tighten spacing or bullets for 1-page ATS fit.`);
    }
    dimensions = {
      skills: skillsScore,
      experienceLevel: expScore,
      educationMatch: eduScore,
      bulletAlignment: bulletScore,
      gaps,
    };
  }

  const urgentCount = issues.filter((i) => i.severity === 'urgent').length;
  const criticalCount = issues.filter((i) => i.severity === 'critical').length;
  const optionalCount = issues.filter((i) => i.severity === 'optional').length;

  return {
    overallScore,
    tier: getTier(overallScore),
    urgentCount,
    criticalCount,
    optionalCount,
    estimatedPages,
    dimensions,
    issues,
    analyzedAt: new Date().toISOString(),
  };
}

export async function generateAuditIssueAiFix(options: {
  issue: ResumeAuditIssue;
  sections: ResumeSections;
  job?: JobPosting | null;
  ollamaBaseUrl: string;
  ollamaModel: string;
  timeoutMs: number;
}): Promise<{
  updatedSections: ResumeSections;
  rationale: string;
  fallbackUsed: boolean;
  warning?: string;
}> {
  const { issue, sections, job, ollamaBaseUrl, ollamaModel, timeoutMs } = options;
  const next = cloneResumeSections(sections);

  const missingContext = job?.match?.missingSkills?.length
    ? `Target Role: ${job.title} at ${job.company}. Relevant target skills: ${[
        ...job.match.matchedSkills.slice(0, 5),
        ...job.match.missingSkills.slice(0, 5),
      ].join(', ')}.`
    : 'General high-impact ATS software engineering resume optimization.';

  const applyNewText = (rewritten: string): ResumeSections => {
    const clean = rewritten.replace(/^[-•*]\s*/, '').replace(/^["']|["']$/g, '').trim();
    if (!clean) return next;

    if (issue.section === 'summary') {
      next.summary = clean;
      return next;
    }

    if (issue.section === 'experience' && issue.entryId !== undefined && issue.bulletIndex !== undefined) {
      next.experience = next.experience.map((exp) => {
        if (exp.id !== issue.entryId) return exp;
        const bullets = [...exp.bullets];
        if (issue.bulletIndex! >= 0 && issue.bulletIndex! < bullets.length) {
          bullets[issue.bulletIndex!] = clean;
        }
        return { ...exp, bullets };
      });
      return next;
    }

    if (issue.section === 'projects' && issue.entryId !== undefined && issue.bulletIndex !== undefined) {
      next.projects = next.projects.map((proj) => {
        if (proj.id !== issue.entryId) return proj;
        const lines = (proj.description || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (issue.bulletIndex! >= 0 && issue.bulletIndex! < lines.length) {
          lines[issue.bulletIndex!] = clean;
          return { ...proj, description: lines.join('\n') };
        }
        return proj;
      });
      return next;
    }

    return next;
  };

  const deterministicRewrite = (): string => {
    const base = cleanBulletText(issue.currentText || '');
    if (issue.section === 'summary') {
      if (!base) {
        return `Software Engineer with hands-on experience in ${(sections.skills ?? []).slice(0, 6).join(', ')}, delivering scalable production applications and measurable engineering impact.`;
      }
      const sentences = base.split(/(?<=[.!?])\s+/).filter(Boolean);
      return sentences.slice(0, 2).join(' ').slice(0, 340);
    }
    let improved = base.replace(WEAK_OPENER_RE, 'Engineered');
    if (!METRIC_RE.test(improved)) {
      improved = improved.replace(/\.$/, '') + ', improving workflow efficiency by [X%] across production operations.';
    }
    return improved;
  };

  const inventory = extractTruthfulnessInventory({
    baseSections: sections,
    job: job ?? undefined,
  });
  const groundingBlock = buildGroundingPromptBlock(inventory, 'strict');

  const prompt = [
    'You are an expert ATS resume writer. Rewrite ONLY the single resume item below to fix the diagnostic issue.',
    `Issue: ${issue.title} — ${issue.detail}`,
    missingContext,
    `Section: ${issue.section}${issue.entryLabel ? ` (${issue.entryLabel})` : ''}`,
    `Current text: ${issue.currentText || '(empty)'}`,
    groundingBlock,
    'Rules:',
    '- Return ONLY the single rewritten bullet or summary text (no quotes, no bullet symbol, no preamble).',
    '- Keep it truthful: NEVER invent fake certifications, fake employers, unverified cloud providers/tools, or fake numbers.',
    issue.section === 'summary'
      ? '- Maximum 3 lines (under 340 characters).'
      : '- Start with a strong past-tense action verb (Architected, Engineered, Built, Optimized, Delivered), keep under 220 characters, and use **bold** sparingly for key tech/impact.',
  ].join('\n');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(timeoutMs, 15000));

  try {
    const endpoint = `${ollamaBaseUrl.replace(/\/+$/, '')}/api/chat`;
    const response = await withHostLlmSlot(isHostOllamaUrl(ollamaBaseUrl), () =>
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: ollamaModel,
          stream: false,
          options: { temperature: 0.2, num_predict: 220 },
          messages: [{ role: 'user', content: prompt }],
        }),
      }),
    );

    if (!response.ok) {
      throw new Error(`Ollama returned HTTP ${response.status}`);
    }

    const json = (await response.json()) as { message?: { content?: string }; response?: string };
    const rewritten = (json.message?.content ?? json.response ?? '').trim();
    if (!rewritten) {
      throw new Error('Ollama returned empty rewrite');
    }

    const check = verifyRewriteTruthfulness({
      originalText: issue.currentText || '',
      rewrittenText: rewritten,
      inventory,
      strictness: 'strict',
    });
    if (!check.ok) {
      const terms = check.violations.map((v) => v.term).slice(0, 3).join(', ');
      return {
        updatedSections: cloneResumeSections(sections),
        rationale: `Truthfulness Guard blocked unverified claim (${terms}) in AI rewrite — kept your original truthful bullet.`,
        fallbackUsed: false,
        warning: `Blocked unverified claim (${terms}).`,
      };
    }

    return {
      updatedSections: applyNewText(rewritten),
      rationale: `AI rewrote ${issue.section}${issue.entryLabel ? ` (${issue.entryLabel})` : ''} to resolve: ${issue.title}`,
      fallbackUsed: false,
    };
  } catch (err) {
    return {
      updatedSections: applyNewText(deterministicRewrite()),
      rationale: `Applied local fallback fix for: ${issue.title}`,
      fallbackUsed: true,
      warning: `Ollama unavailable (${err instanceof Error ? err.message : 'offline'}); applied local fallback rewrite.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
