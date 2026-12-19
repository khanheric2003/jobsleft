import { cloneResumeSections } from '../../shared/constants.js';
import type {
  CompetencyMatchItem,
  JobPosting,
  ResumeSections,
  TruthfulnessGuardSummary,
  TruthfulnessStrictness,
} from '../../shared/types.js';
import {
  type JdAnalyzerOllamaConfig,
  analyzeCompetencyMatrix,
} from './jd-analyzer.js';
import { isHostOllamaUrl, withHostLlmSlot } from './llm-queue.js';
import {
  type TruthfulnessInventory,
  buildGroundingPromptBlock,
  extractTruthfulnessInventory,
  verifyRewriteTruthfulness,
} from './truthfulness-guard.js';

export interface CompetencyBulletTarget {
  competency: string;
  targetType: 'experience' | 'projects' | 'summary' | 'unbridgeable';
  entryId?: string;
  entryLabel?: string;
  bulletIndex?: number;
  bridgeAngle: string;
}

export interface UnbridgeableCompetencyGap {
  competency: string;
  reason: string;
}

interface CatalogBullet {
  key: string;
  section: 'experience' | 'projects';
  entryId: string;
  entryLabel: string;
  bulletIndex: number;
  text: string;
}

function buildBulletCatalog(sections: ResumeSections): CatalogBullet[] {
  const catalog: CatalogBullet[] = [];
  for (const exp of sections.experience ?? []) {
    (exp.bullets ?? []).forEach((b, idx) => {
      const text = b.trim();
      if (!text) return;
      catalog.push({
        key: `exp:${exp.id}:${idx}`,
        section: 'experience',
        entryId: exp.id,
        entryLabel: `${exp.company} (${exp.role})`,
        bulletIndex: idx,
        text,
      });
    });
  }
  for (const proj of sections.projects ?? []) {
    const lines = (proj.description || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    lines.forEach((line, idx) => {
      catalog.push({
        key: `proj:${proj.id}:${idx}`,
        section: 'projects',
        entryId: proj.id,
        entryLabel: proj.name,
        bulletIndex: idx,
        text: line,
      });
    });
  }
  return catalog;
}

function tokenizeSignificant(text: string): Set<string> {
  const stop = new Set([
    'with', 'that', 'this', 'from', 'into', 'your', 'have', 'will', 'work', 'using',
    'team', 'across', 'build', 'and', 'for', 'the', 'their', 'more', 'than', 'based',
  ]);
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9+#./-]+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
  return new Set(tokens);
}

function extractJsonObj(raw: string): Record<string, unknown> | null {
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

export function mapCompetenciesHeuristic(
  competencies: string[],
  sections: ResumeSections,
  competencyNotes?: Record<string, string>,
): CompetencyBulletTarget[] {
  const catalog = buildBulletCatalog(sections);
  const usageCount = new Map<string, number>();

  return competencies.map((comp) => {
    const userNote = competencyNotes?.[comp]?.trim() || '';
    const compTokens = tokenizeSignificant(`${comp} ${userNote}`);

    // Domain-aware synonym boosts (strict word boundaries so "maintain" doesn't match "ai")
    const lowerComp = `${comp} ${userNote}`.toLowerCase();
    const resumeCorpus = [
      sections.summary,
      ...(sections.skills ?? []),
      ...catalog.map((c) => `${c.entryLabel} ${c.text}`),
    ]
      .join(' ')
      .toLowerCase();

    // If the competency explicitly requires a proprietary enterprise platform not present in resume or userNote, flag honestly as unbridgeable
    const proprietaryTools = [
      'sharepoint',
      'power bi',
      'power apps',
      'power automate',
      'salesforce',
      'servicenow',
      'sap',
      'dynamics 365',
      'tableau',
      'workday',
      'erp',
      'crm',
      'microsoft 365',
    ];
    const missingProprietary = proprietaryTools.filter(
      (tool) =>
        new RegExp(`\\b${tool.replace(/\s+/g, '\\s+')}\\b`, 'i').test(comp) &&
        !resumeCorpus.includes(tool) &&
        !userNote.toLowerCase().includes(tool),
    );
    if (missingProprietary.length > 0 && !userNote) {
      return {
        competency: comp,
        targetType: 'unbridgeable',
        bridgeAngle: `Requires ${missingProprietary.join(', ')} which is not currently on your resume.`,
      };
    }

    const boostTerms: string[] = [];
    if (/\b(ci\/cd|build|deploy|deployment|release|rollback|pipeline)\b/.test(lowerComp)) {
      boostTerms.push('ci/cd', 'azure', 'devops', 'docker', 'pipeline', 'test');
    }
    if (/\b(identity|access|security|data-protection|privacy|secret|secrets|auth|authentication)\b/.test(lowerComp)) {
      boostTerms.push('aes-gcm', 'encrypt', 'security', 'auth', 'firebase', 'oauth', 'jwt');
    }
    if (/\b(logging|monitoring|alerting|troubleshoot|diagnos\w*|debug\w*)\b/.test(lowerComp)) {
      boostTerms.push('pipeline', 'test', 'bug', 'reliability', 'latency', 'azure', 'etl');
    }
    if (/\b(predict\w*|forecast\w*|model\w*|ml|ai|workflow|automation)\b/.test(lowerComp)) {
      boostTerms.push('python', 'pytorch', 'scikit', 'llm', 'langchain', 'time-series', 'automated', 'etl');
    }
    if (/\b(api|apis|integrat\w*|database|backend|full-stack|react|web)\b/.test(lowerComp)) {
      boostTerms.push('react', 'next.js', 'supabase', 'api', 'rdbms', 'neo4j', 'firebase', 'etl');
    }

    let best: CatalogBullet | null = null;
    let bestScore = 0;

    for (const b of catalog) {
      if ((usageCount.get(b.key) ?? 0) >= 2) continue;
      const bTokens = tokenizeSignificant(`${b.entryLabel} ${b.text}`);
      const bLower = `${b.entryLabel} ${b.text}`.toLowerCase();
      let overlap = 0;
      for (const t of compTokens) {
        if (bTokens.has(t)) overlap += 2;
      }
      for (const bt of boostTerms) {
        if (bLower.includes(bt)) overlap += 2.5;
      }
      if (overlap > bestScore) {
        bestScore = overlap;
        best = b;
      }
    }

    if (!best || (bestScore < 2.5 && !userNote)) {
      return {
        competency: comp,
        targetType: 'unbridgeable',
        bridgeAngle:
          'No directly related tool or project found on resume; best addressed via a truthful note, new project, or cover letter.',
      };
    }

    usageCount.set(best.key, (usageCount.get(best.key) ?? 0) + 1);
    return {
      competency: comp,
      targetType: best.section,
      entryId: best.entryId,
      entryLabel: best.entryLabel,
      bulletIndex: best.bulletIndex,
      bridgeAngle: userNote
        ? `Incorporate truthful user context ("${userNote}") into this bullet.`
        : `Reframe existing ${best.entryLabel} achievement using the job's terminology for this competency.`,
    };
  });
}

export async function mapCompetenciesToTargets(
  competencies: string[],
  sections: ResumeSections,
  job: JobPosting,
  ollamaConfig: JdAnalyzerOllamaConfig,
  competencyNotes?: Record<string, string>,
): Promise<{ targets: CompetencyBulletTarget[]; fallbackUsed: boolean }> {
  const catalog = buildBulletCatalog(sections);
  const heuristic = mapCompetenciesHeuristic(competencies, sections, competencyNotes);
  if (catalog.length === 0 || competencies.length === 0) {
    return { targets: heuristic, fallbackUsed: true };
  }

  const prompt = [
    'You are a Balanced Truthful Alignment resume strategist.',
    'Map each target job competency to the SINGLE best-fitting existing resume bullet that has real, truthful overlap.',
    'If a competency requires a specialized platform/tool with ZERO overlap on the resume (and no user note was given), mark bulletKey as "UNBRIDGEABLE".',
    'Return ONLY JSON: { "mappings": [ { "competency": string, "bulletKey": string, "bridgeAngle": string } ] }',
    '',
    `TARGET ROLE: ${job.title} at ${job.company}`,
    'AVAILABLE RESUME BULLETS:',
    ...catalog.map((b) => `- ${b.key} [${b.entryLabel}]: ${b.text}`),
    '',
    'COMPETENCIES TO MAP:',
    ...competencies.map((c, i) => {
      const note = competencyNotes?.[c]?.trim();
      return `${i + 1}. ${c}${note ? `  [User truthful note: ${note}]` : ''}`;
    }),
  ].join('\n');

  if (ollamaConfig.enabled === false) {
    return { targets: heuristic, fallbackUsed: true };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(ollamaConfig.timeoutMs, 18000));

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
          options: { temperature: 0.1, num_predict: 650 },
          messages: [{ role: 'user', content: prompt }],
        }),
      }),
    );
    if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
    const json = (await response.json()) as { message?: { content?: string }; response?: string };
    const parsed = extractJsonObj(json.message?.content ?? json.response ?? '');
    const rawMappings = Array.isArray(parsed?.mappings) ? parsed.mappings : [];
    if (rawMappings.length === 0) throw new Error('Empty mappings');

    const catalogByKey = new Map(catalog.map((b) => [b.key, b]));
    const usage = new Map<string, number>();

    const targets: CompetencyBulletTarget[] = competencies.map((comp, idx) => {
      const found =
        rawMappings.find(
          (m) =>
            m &&
            typeof m === 'object' &&
            typeof (m as Record<string, unknown>).competency === 'string' &&
            (m as Record<string, unknown>).competency?.toString().toLowerCase().trim() ===
              comp.toLowerCase().trim(),
        ) ?? rawMappings[idx];

      if (!found || typeof found !== 'object') return heuristic[idx];
      const rec = found as Record<string, unknown>;
      const bKey = typeof rec.bulletKey === 'string' ? rec.bulletKey.trim() : '';
      const angle =
        typeof rec.bridgeAngle === 'string' && rec.bridgeAngle.trim()
          ? rec.bridgeAngle.trim()
          : heuristic[idx].bridgeAngle;

      if (bKey.toUpperCase() === 'UNBRIDGEABLE') {
        // If user explicitly provided truthful context, still bridge it using heuristic best bullet
        if (competencyNotes?.[comp]?.trim() && heuristic[idx].targetType !== 'unbridgeable') {
          return { ...heuristic[idx], bridgeAngle: angle };
        }
        return { competency: comp, targetType: 'unbridgeable', bridgeAngle: angle };
      }

      const matchedBullet = catalogByKey.get(bKey);
      if (!matchedBullet || (usage.get(bKey) ?? 0) >= 2) {
        return heuristic[idx];
      }
      usage.set(bKey, (usage.get(bKey) ?? 0) + 1);
      return {
        competency: comp,
        targetType: matchedBullet.section,
        entryId: matchedBullet.entryId,
        entryLabel: matchedBullet.entryLabel,
        bulletIndex: matchedBullet.bulletIndex,
        bridgeAngle: angle,
      };
    });

    return { targets, fallbackUsed: false };
  } catch {
    return { targets: heuristic, fallbackUsed: true };
  } finally {
    clearTimeout(timeout);
  }
}

function getBulletText(sections: ResumeSections, target: CompetencyBulletTarget): string {
  if (target.targetType === 'experience' && target.entryId && target.bulletIndex !== undefined) {
    const exp = sections.experience.find((e) => e.id === target.entryId);
    return exp?.bullets[target.bulletIndex] ?? '';
  }
  if (target.targetType === 'projects' && target.entryId && target.bulletIndex !== undefined) {
    const proj = sections.projects.find((p) => p.id === target.entryId);
    const lines = (proj?.description || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines[target.bulletIndex] ?? '';
  }
  return '';
}

function setBulletText(
  sections: ResumeSections,
  target: CompetencyBulletTarget,
  newText: string,
): void {
  const clean = newText
    .replace(/^[-•▪▸*]\s*/, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\r?\n+/g, ' ')
    .trim();
  if (!clean) return;

  if (target.targetType === 'experience' && target.entryId && target.bulletIndex !== undefined) {
    const exp = sections.experience.find((e) => e.id === target.entryId);
    if (exp && target.bulletIndex >= 0 && target.bulletIndex < exp.bullets.length) {
      exp.bullets[target.bulletIndex] = clean;
    }
  } else if (target.targetType === 'projects' && target.entryId && target.bulletIndex !== undefined) {
    const proj = sections.projects.find((p) => p.id === target.entryId);
    if (proj) {
      const lines = (proj.description || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (target.bulletIndex >= 0 && target.bulletIndex < lines.length) {
        lines[target.bulletIndex] = clean;
        proj.description = lines.join('\n');
      }
    }
  }
}

async function callOllamaSingleBullet(
  prompt: string,
  ollamaConfig: JdAnalyzerOllamaConfig,
): Promise<string> {
  if (ollamaConfig.enabled === false) {
    throw new Error('Ollama disabled');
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
          options: { temperature: 0.2, num_predict: 180 },
          messages: [{ role: 'user', content: prompt }],
        }),
      }),
    );
    if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
    const json = (await response.json()) as { message?: { content?: string }; response?: string };
    const rewritten = (json.message?.content ?? json.response ?? '')
      .replace(/^[-•▪▸*]\s*/, '')
      .replace(/^["']|["']$/g, '')
      .replace(/\r?\n+/g, ' ')
      .trim();
    if (!rewritten || rewritten.length < 25) throw new Error('Empty rewrite');
    return rewritten;
  } finally {
    clearTimeout(timeout);
  }
}

async function rewriteSingleBulletForCompetency(params: {
  target: CompetencyBulletTarget;
  currentText: string;
  originalBaselineText: string;
  userNote?: string;
  refinementFeedback?: string;
  job: JobPosting;
  ollamaConfig: JdAnalyzerOllamaConfig;
  inventory: TruthfulnessInventory;
  strictness: TruthfulnessStrictness;
}): Promise<{
  text: string;
  changed: boolean;
  fallbackUsed: boolean;
  repaired?: boolean;
  blockedReason?: string;
}> {
  const {
    target,
    currentText,
    originalBaselineText,
    userNote,
    refinementFeedback,
    job,
    ollamaConfig,
    inventory,
    strictness,
  } = params;
  if (!currentText.trim()) return { text: currentText, changed: false, fallbackUsed: true };

  const groundingBlock = buildGroundingPromptBlock(inventory, strictness);
  const prompt = [
    'You are a careful, truthful ATS resume editor.',
    'Rewrite ONLY this SINGLE resume bullet point to align with the target competency WITHOUT inventing any unverified tools, clouds, metrics, or process claims.',
    `Target Role: ${job.title} at ${job.company}`,
    `Entry: ${target.entryLabel ?? target.targetType}`,
    `Target Competency to Demonstrate: ${target.competency}`,
    `Bridge Strategy: ${target.bridgeAngle}`,
    userNote ? `Candidate Truthful Context Note: ${userNote}` : '',
    refinementFeedback ? `Previous Evaluator Feedback (fix this gap truthfully): ${refinementFeedback}` : '',
    `Original Bullet: ${currentText}`,
    groundingBlock,
    'OUTPUT RULES:',
    '- Return ONLY the single rewritten bullet line (no quotes, no leading dash/bullet, no newlines, no preamble).',
    '- Start with a strong past-tense action verb and keep length concise (under 225 characters).',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    let rewritten = await callOllamaSingleBullet(prompt, ollamaConfig);
    let check = verifyRewriteTruthfulness({
      originalText: originalBaselineText,
      rewrittenText: rewritten,
      inventory,
      strictness,
      userNote,
    });

    let repaired = false;
    if (!check.ok) {
      // 1-pass targeted auto-repair telling Ollama the exact violations to remove
      const violationList = check.violations.map((v) => v.detail).join('; ');
      const repairPrompt = [
        'Your previous resume bullet rewrite violated truthfulness rules and added unverified claims:',
        `VIOLATIONS: ${violationList}`,
        `Original Truthful Bullet: ${originalBaselineText}`,
        `Rejected Rewrite: ${rewritten}`,
        groundingBlock,
        'Fix the rewrite now by removing ALL unverified tools, clouds, metrics, and claims so it stays 100% faithful to the Original Truthful Bullet. Return ONLY the single corrected bullet line.',
      ].join('\n');

      try {
        const repairedText = await callOllamaSingleBullet(repairPrompt, ollamaConfig);
        const recheck = verifyRewriteTruthfulness({
          originalText: originalBaselineText,
          rewrittenText: repairedText,
          inventory,
          strictness,
          userNote,
        });
        if (recheck.ok) {
          rewritten = repairedText;
          check = recheck;
          repaired = true;
        }
      } catch {
        // Fall through to reject
      }
    }

    if (!check.ok) {
      const blockedTerms = check.violations.map((v) => v.term).slice(0, 3).join(', ');
      return {
        text: currentText,
        changed: false,
        fallbackUsed: false,
        blockedReason: `Blocked unverified claim (${blockedTerms}) in ${target.entryLabel ?? 'bullet'}`,
      };
    }

    return {
      text: rewritten,
      changed: rewritten !== currentText.trim(),
      fallbackUsed: false,
      repaired,
    };
  } catch {
    // Deterministic truthful fallback if Ollama is offline
    const suffix = userNote ? ` (${userNote})` : '';
    const fallback = currentText.trim().replace(/\.$/, '') + `${suffix}.`;
    return { text: fallback, changed: fallback !== currentText.trim(), fallbackUsed: true };
  }
}

export async function runClosedLoopCompetencyTailoring(params: {
  sections: ResumeSections;
  baseSections?: ResumeSections;
  job: JobPosting;
  selectedCompetencies: string[];
  competencyNotes?: Record<string, string>;
  strictness?: TruthfulnessStrictness;
  neverClaimTerms?: string[];
  ollamaConfig: JdAnalyzerOllamaConfig;
}): Promise<{
  updatedSections: ResumeSections;
  verifiedCompetencies: CompetencyMatchItem[];
  unbridgeableGaps: UnbridgeableCompetencyGap[];
  changesSummary: string[];
  guardrailSummary: TruthfulnessGuardSummary;
  fallbackUsed: boolean;
}> {
  const {
    job,
    selectedCompetencies,
    competencyNotes,
    ollamaConfig,
    strictness = 'strict',
    neverClaimTerms = [],
  } = params;
  const working = cloneResumeSections(params.sections);
  const groundTruth = params.baseSections ?? params.sections;
  const inventory = extractTruthfulnessInventory({
    baseSections: groundTruth,
    job,
    competencyNotes,
    neverClaimTerms,
  });
  const changesSummary: string[] = [];
  const guardrailNotes: string[] = [];
  let blockedCount = 0;
  let repairedCount = 0;
  let anyFallback = false;

  // Stage 1: Map each checked competency -> 1 specific Experience or Project bullet (or Unbridgeable)
  const { targets, fallbackUsed: mapFallback } = await mapCompetenciesToTargets(
    selectedCompetencies,
    working,
    job,
    ollamaConfig,
    competencyNotes,
  );
  if (mapFallback) anyFallback = true;

  const unbridgeableGaps: UnbridgeableCompetencyGap[] = [];
  const bridgeableTargets: CompetencyBulletTarget[] = [];

  for (const t of targets) {
    if (t.targetType === 'unbridgeable') {
      unbridgeableGaps.push({ competency: t.competency, reason: t.bridgeAngle });
    } else if (bridgeableTargets.length < 6) {
      bridgeableTargets.push(t);
    }
  }

  // Stage 2: Targeted Single-Bullet Rewrites (up to 6 mapped bullets)
  for (const target of bridgeableTargets) {
    const currentText = getBulletText(working, target);
    const originalBaselineText = getBulletText(groundTruth, target) || currentText;
    if (!currentText) continue;
    const res = await rewriteSingleBulletForCompetency({
      target,
      currentText,
      originalBaselineText,
      userNote: competencyNotes?.[target.competency],
      job,
      ollamaConfig,
      inventory,
      strictness,
    });
    if (res.fallbackUsed) anyFallback = true;
    if (res.repaired) {
      repairedCount += 1;
      guardrailNotes.push(`Repaired over-exaggeration in ${target.entryLabel ?? 'bullet'}`);
    }
    if (res.blockedReason) {
      blockedCount += 1;
      guardrailNotes.push(res.blockedReason);
    }
    if (res.changed) {
      setBulletText(working, target, res.text);
      changesSummary.push(
        `Reframed ${target.entryLabel} bullet #${(target.bulletIndex ?? 0) + 1} to demonstrate "${target.competency.slice(0, 62)}${target.competency.length > 62 ? '…' : ''}"`,
      );
    }
  }

  // Stage 3: Verify against the Competency Matrix Evaluator
  let verifyRes = await analyzeCompetencyMatrix(job, working, ollamaConfig);
  if (verifyRes.fallbackUsed) anyFallback = true;

  // Stage 4: 1-Pass Focused Refinement on up to 3 mapped competencies that are STILL not_shown
  if (!verifyRes.fallbackUsed && bridgeableTargets.length > 0) {
    const stillMissingTargets = bridgeableTargets
      .filter((t) => {
        const matchRow = verifyRes.competencies.find(
          (c) =>
            c.competency.toLowerCase().trim() === t.competency.toLowerCase().trim() ||
            c.competency.toLowerCase().includes(t.competency.toLowerCase().slice(0, 30)),
        );
        return matchRow && matchRow.status === 'not_shown';
      })
      .slice(0, 3);

    if (stillMissingTargets.length > 0) {
      let refinedAny = false;
      for (const target of stillMissingTargets) {
        const currentText = getBulletText(working, target);
        const originalBaselineText = getBulletText(groundTruth, target) || currentText;
        if (!currentText) continue;
        const refine = await rewriteSingleBulletForCompetency({
          target,
          currentText,
          originalBaselineText,
          userNote: competencyNotes?.[target.competency],
          refinementFeedback:
            'The evaluator still marked this competency as Not Shown. Make the technical evidence clearer using ONLY truthful facts already in the original bullet.',
          job,
          ollamaConfig,
          inventory,
          strictness,
        });
        if (refine.repaired) {
          repairedCount += 1;
          guardrailNotes.push(`Repaired over-exaggeration during refinement in ${target.entryLabel ?? 'bullet'}`);
        }
        if (refine.blockedReason) {
          blockedCount += 1;
          guardrailNotes.push(refine.blockedReason);
        }
        if (refine.changed) {
          setBulletText(working, target, refine.text);
          refinedAny = true;
        }
      }
      if (refinedAny) {
        verifyRes = await analyzeCompetencyMatrix(job, working, ollamaConfig);
        changesSummary.push(
          `Ran 1-pass closed-loop refinement on ${stillMissingTargets.length} remaining competenc${stillMissingTargets.length === 1 ? 'y' : 'ies'}`,
        );
      }
    }
  }

  return {
    updatedSections: working,
    verifiedCompetencies: verifyRes.competencies,
    unbridgeableGaps,
    changesSummary,
    guardrailSummary: {
      strictness,
      blockedCount,
      repairedCount,
      notes: guardrailNotes,
    },
    fallbackUsed: anyFallback,
  };
}
