import React, { useEffect, useState } from 'react';
import type {
  AuditSeverity,
  BaseResumeRecord,
  EducationItem,
  ExperienceItem,
  ProjectItem,
  ResumeAuditIssue,
  ResumeAuditReport,
  ResumeSections,
  SkillCategoryGroup,
  UserProfile,
} from '../../shared/types.js';
import { apiClient } from '../api/client.js';
import { DownloadIcon, GlobeIcon, MailIcon, MapPinIcon, PhoneIcon, SparkleIcon } from './Icons.js';

interface BaseResumeEditorProps {
  resume: BaseResumeRecord;
  canDelete: boolean;
  onBack: () => void;
  onSaved: (updated: BaseResumeRecord, allResumes: BaseResumeRecord[]) => Promise<void> | void;
  onDeleted: (id: string) => Promise<void> | void;
  onSetPrimary: (id: string) => Promise<void> | void;
}

const DEFAULT_SKILL_BUCKETS: Array<{ name: string; keywords: string[] }> = [
  {
    name: 'Languages',
    keywords: [
      'c#',
      'typescript',
      'javascript',
      'python',
      'sql',
      'c/c++',
      'c++',
      'html',
      'css',
      'r',
      'java',
      'go',
      'rust',
      'dart',
      'kotlin',
      'swift',
    ],
  },
  {
    name: 'Frontend',
    keywords: [
      'react',
      'avalonia',
      'tailwind',
      'material-ui',
      'mui',
      'next.js',
      'nextjs',
      'vue',
      'angular',
      'flutter',
      'ui/ux',
      'ux/ui',
    ],
  },
  {
    name: 'Backend',
    keywords: [
      'oauth',
      'jwt',
      'rabbitmq',
      'api gateway',
      '.net',
      'node.js',
      'express',
      'flask',
      'fastapi',
      'cryptography',
      'aes-gcm',
      'websocket',
      'rest api',
      'graphql',
      'django',
      'spring',
    ],
  },
  {
    name: 'Cloud & Tools',
    keywords: [
      'git',
      'docker',
      'kubernetes',
      'azure devops',
      'google cloud',
      'gcp',
      'aws',
      'firebase',
      'supabase',
      'vs code',
      'visual studio',
      'jira',
      'confluence',
    ],
  },
  {
    name: 'Databases',
    keywords: ['neo4j', 'redis', 'postgresql', 'postgres', 'chromadb', 'mongodb', 'mysql', 'sqlite', 'dynamodb'],
  },
  {
    name: 'Finance & Accounting',
    keywords: [
      'financial modeling',
      'dcf',
      'valuation',
      'fp&a',
      'forecasting',
      'budgeting',
      'gaap',
      'ifrs',
      'bloomberg',
      'capital iq',
      'factset',
      'quickbooks',
      'sap',
      'netsuite',
      'excel',
      'vba',
      'risk management',
      'credit analysis',
      'portfolio management',
      'derivatives',
      'fixed income',
      'equities',
      'corporate finance',
      'investment banking',
      'm&a',
      'audit',
      'tax',
      'cpa',
      'cfa',
      'actuarial',
    ],
  },
  {
    name: 'Business & Strategy',
    keywords: [
      'business analysis',
      'stakeholder management',
      'project management',
      'product strategy',
      'go-to-market',
      'operations',
      'supply chain',
      'procurement',
      'salesforce',
      'hubspot',
      'crm',
      'erp',
      'lean',
      'six sigma',
      'pmp',
      'powerpoint',
      'tableau',
      'power bi',
    ],
  },
  {
    name: 'Marketing & Design',
    keywords: [
      'seo',
      'sem',
      'google analytics',
      'content marketing',
      'brand strategy',
      'copywriting',
      'social media',
      'figma',
      'adobe',
      'photoshop',
      'illustrator',
      'user research',
      'prototyping',
    ],
  },
  {
    name: 'DevOps & AI/ML',
    keywords: [
      'ci/cd',
      'linux',
      'testing',
      'langchain',
      'numpy',
      'pandas',
      'bash',
      'copilot',
      'antigravity',
      'pytorch',
      'scikit',
      'machine learning',
      'data analysis',
      'llm',
      'rag',
    ],
  },
];

function buildSkillCategories(sections: ResumeSections): SkillCategoryGroup[] {
  if (sections.skillCategories && sections.skillCategories.length > 0) {
    return sections.skillCategories.map((c) => ({ name: c.name, items: [...c.items] }));
  }

  const groups: SkillCategoryGroup[] = DEFAULT_SKILL_BUCKETS.map((b) => ({
    name: b.name,
    items: [],
  }));

  for (const rawSkill of sections.skills ?? []) {
    const skill = rawSkill.trim();
    if (!skill) continue;
    const lower = skill.toLowerCase();
    let placed = false;

    for (let i = 0; i < DEFAULT_SKILL_BUCKETS.length; i++) {
      const bucket = DEFAULT_SKILL_BUCKETS[i];
      if (
        bucket.keywords.some((kw) => {
          if (kw === 'r') return lower === 'r';
          if (kw === 'git') return lower === 'git';
          if (kw === 'sql') return lower === 'sql' || lower.startsWith('sql (');
          return lower.includes(kw);
        })
      ) {
        groups[i].items.push(skill);
        placed = true;
        break;
      }
    }

    if (!placed) {
      groups[groups.length - 1].items.push(skill);
    }
  }

  return groups;
}

function flattenSkillCategories(groups: SkillCategoryGroup[]): string[] {
  const seen = new Set<string>();
  const flat: string[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed.toLowerCase())) {
        seen.add(trimmed.toLowerCase());
        flat.push(trimmed);
      }
    }
  }
  return flat;
}

export const BaseResumeEditor: React.FC<BaseResumeEditorProps> = ({
  resume,
  canDelete,
  onBack,
  onSaved,
  onDeleted,
  onSetPrimary,
}) => {
  const [name, setName] = useState(resume.name);
  const [targetJobTitles, setTargetJobTitles] = useState(resume.targetJobTitles || '');
  const [editingInfo, setEditingInfo] = useState(false);

  // Personal contact info (synced with UserProfile)
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [locationText, setLocationText] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');

  // Structured sections
  const [summary, setSummary] = useState(resume.sections.summary || '');
  const [education, setEducation] = useState<EducationItem[]>(() =>
    (resume.sections.education ?? []).map((e, idx) => ({
      ...e,
      location: e.location || (idx === 0 ? 'Edmonton, AB' : ''),
      achievements:
        e.achievements && e.achievements.length > 0
          ? [...e.achievements]
          : idx === 0
            ? [...(resume.sections.certifications ?? [])]
            : [],
    })),
  );
  const [experience, setExperience] = useState<ExperienceItem[]>(() =>
    (resume.sections.experience ?? []).map((ex) => ({
      ...ex,
      bullets: [...(ex.bullets ?? [])],
    })),
  );
  const [projects, setProjects] = useState<ProjectItem[]>(() =>
    (resume.sections.projects ?? []).map((p) => ({
      ...p,
      technologies: [...(p.technologies ?? [])],
    })),
  );
  const [skillCategories, setSkillCategories] = useState<SkillCategoryGroup[]>(() =>
    buildSkillCategories(resume.sections),
  );

  // Inline chip inputs
  const [achievementInputs, setAchievementInputs] = useState<Record<string, string>>({});
  const [skillInputs, setSkillInputs] = useState<Record<number, string>>({});
  const [pubCerts, setPubCerts] = useState<Array<{ id: string; title: string; description: string }>>(() =>
    (resume.sections.certifications ?? []).map((raw, idx) => {
      const colonIdx = raw.indexOf(':');
      if (colonIdx > 0 && colonIdx < 70) {
        return {
          id: `pub_${idx}`,
          title: raw.slice(0, colonIdx).trim(),
          description: raw.slice(colonIdx + 1).trim(),
        };
      }
      return { id: `pub_${idx}`, title: raw.trim(), description: '' };
    }),
  );

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auditReport, setAuditReport] = useState<ResumeAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [fixingIssueId, setFixingIssueId] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<AuditSeverity | null>(null);

  useEffect(() => {
    let active = true;
    void apiClient.getProfile().then((res) => {
      if (!active) return;
      const p = res.profile;
      setProfile(p);
      setFullName(p.fullName || [p.preferredFirstName || p.firstName, p.middleName, p.preferredLastName || p.lastName].filter(Boolean).join(' '));
      setEmail(p.email || '');
      setPhone(p.phone || '');
      const loc = [p.location?.city, p.location?.state].filter(Boolean).join(', ');
      setLocationText(loc);
      setLinkedinUrl(p.linkedinUrl || '');
      setGithubUrl(p.githubUrl || '');
      setPortfolioUrl(p.portfolioUrl || '');
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function buildSectionsPayload(): ResumeSections {
    const certs = pubCerts
      .map((item) => {
        const t = item.title.trim();
        const d = item.description.trim();
        if (!t) return '';
        return d ? `${t}: ${d}` : t;
      })
      .filter(Boolean);
    return {
      summary: summary.trim(),
      skills: flattenSkillCategories(skillCategories),
      skillCategories: skillCategories.map((c) => ({
        name: c.name,
        items: c.items.map((s) => s.trim()).filter(Boolean),
      })),
      experience: experience.map((ex) => ({
        ...ex,
        bullets: ex.bullets.map((b) => b.trim()).filter(Boolean),
      })),
      education: education.map((ed) => ({
        ...ed,
        achievements: (ed.achievements ?? []).map((a) => a.trim()).filter(Boolean),
      })),
      projects: projects.map((pr) => ({
        ...pr,
        technologies: (pr.technologies ?? []).map((t) => t.trim()).filter(Boolean),
      })),
      certifications: certs,
    };
  }

  async function handleRunAudit() {
    setAuditing(true);
    setError(null);
    try {
      const res = await apiClient.auditResume({ sections: buildSectionsPayload() });
      setAuditReport(res.audit);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resume analysis failed');
    } finally {
      setAuditing(false);
    }
  }

  async function handleApplyAuditFix(issue: ResumeAuditIssue) {
    setFixingIssueId(issue.id);
    setError(null);
    try {
      const res = await apiClient.applyAuditAiFix({
        sections: buildSectionsPayload(),
        issue,
      });
      setSummary(res.updatedSections.summary || '');
      setExperience(res.updatedSections.experience.map((ex) => ({ ...ex, bullets: [...ex.bullets] })));
      setProjects(res.updatedSections.projects.map((pr) => ({ ...pr, technologies: [...pr.technologies] })));
      setAuditReport(res.audit);
      setDirty(true);
      setNotice(res.warning ? `${res.rationale} (${res.warning})` : res.rationale);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Fix failed');
    } finally {
      setFixingIssueId(null);
    }
  }

  useEffect(() => {
    void handleRunAudit();
  }, [resume.id]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const sections = buildSectionsPayload();
      const res = await apiClient.updateBaseResume(resume.id, {
        name: name.trim() || resume.name,
        targetJobTitles: targetJobTitles.trim(),
        sections,
      });

      // Also persist personal contact edits to UserProfile if changed
      if (profile) {
        const [cityPart, statePart] = locationText.split(',').map((s) => s.trim());
        await apiClient.updateProfile({
          fullName: fullName.trim() || profile.fullName,
          email: email.trim() || profile.email,
          phone: phone.trim() || profile.phone,
          linkedinUrl: linkedinUrl.trim(),
          githubUrl: githubUrl.trim(),
          portfolioUrl: portfolioUrl.trim(),
          location: {
            ...profile.location,
            city: cityPart ?? profile.location.city,
            state: statePart ?? profile.location.state,
          },
        });
      }

      setDirty(false);
      setNotice('Saved resume changes.');
      await onSaved(res.resume, res.resumes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save resume');
    } finally {
      setSaving(false);
    }
  }

  async function handleExportPdf() {
    setExporting(true);
    setError(null);
    try {
      const sections = buildSectionsPayload();
      const res = await fetch('/api/resumes/preview-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sections }),
      });
      if (!res.ok) throw new Error('Failed to export PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(name || 'resume').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="base-resume-editor" data-testid="base-resume-editor">
      {/* Top Action Bar (matching screenshot) */}
      <div className="bre-topbar">
        <div className="bre-topbar-left">
          <button
            type="button"
            className="btn btn-secondary btn-sm bre-close-btn"
            onClick={onBack}
            title="Back to Resume Library"
            data-testid="bre-back-btn"
          >
            ✕
          </button>
          <div className="bre-title-pill">
            {resume.isPrimary && <span title="Primary Resume">★</span>}
            <strong>{name}</strong>
            {targetJobTitles && (
              <>
                <span className="muted-sm">·</span>
                <span className="muted-sm">{targetJobTitles}</span>
              </>
            )}
          </div>
          {dirty && <span className="pill pill-warn">Unsaved</span>}
        </div>

        <div className="bre-topbar-actions">
          {!resume.isPrimary && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void onSetPrimary(resume.id)}
            >
              ★ Set Primary
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setEditingInfo((prev) => !prev)}
          >
            Edit Resume Info
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={exporting}
            onClick={() => void handleExportPdf()}
          >
            <DownloadIcon size={14} /> {exporting ? 'Exporting...' : 'Export PDF'}
          </button>
          <button
            type="button"
            className="btn btn-mint btn-sm"
            disabled={saving}
            onClick={() => void handleSave()}
            data-testid="bre-save-btn"
          >
            {saving ? 'Saving...' : 'Save Resume'}
          </button>
          {canDelete && (
            <button
              type="button"
              className="btn btn-danger-outline btn-sm"
              onClick={() => void onDeleted(resume.id)}
            >
              Delete
            </button>
          )}
        </div>
      </div>

      {editingInfo && (
        <div className="card bre-info-bar">
          <div className="form-grid">
            <label className="field">
              <span>Resume Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <label className="field">
              <span>Target Job Titles</span>
              <input
                type="text"
                value={targetJobTitles}
                placeholder="Software Developer, Software Engineer, Web Developer"
                onChange={(e) => {
                  setTargetJobTitles(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
          </div>
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {/* Top Resume Audit & Re-Analyze Bar (matching Jobright Base Resume Audit) */}
      {auditReport && (
        <div className="card" style={{ padding: '12px 16px' }} data-testid="bre-audit-bar">
          <div className="ats-audit-bar" style={{ borderBottom: 'none', paddingBottom: 0, marginBottom: 0 }}>
            <div className="row-wrap">
              <span className="resume-hex-badge" aria-hidden="true">
                {auditReport.overallScore >= 80 ? 'A' : auditReport.overallScore >= 65 ? 'B' : 'C'}
              </span>
              <div className="ats-live-score-chip">
                <strong>{auditReport.overallScore}%</strong>
                <span className="muted-sm">{auditReport.tier}</span>
              </div>
              <span className="muted-sm">
                Metrics/Bullets {auditReport.dimensions.bulletAlignment}% · ~{auditReport.estimatedPages}p
              </span>
            </div>
            <div className="row-wrap">
              <button
                type="button"
                className={`audit-pill audit-pill-urgent ${auditFilter === 'urgent' ? 'active' : ''}`}
                onClick={() => setAuditFilter((prev) => (prev === 'urgent' ? null : 'urgent'))}
              >
                <strong>{auditReport.urgentCount}</strong> URGENT FIX
              </button>
              <button
                type="button"
                className={`audit-pill audit-pill-critical ${auditFilter === 'critical' ? 'active' : ''}`}
                onClick={() => setAuditFilter((prev) => (prev === 'critical' ? null : 'critical'))}
              >
                <strong>{auditReport.criticalCount}</strong> CRITICAL FIX
              </button>
              <button
                type="button"
                className={`audit-pill audit-pill-optional ${auditFilter === 'optional' ? 'active' : ''}`}
                onClick={() => setAuditFilter((prev) => (prev === 'optional' ? null : 'optional'))}
              >
                <strong>{auditReport.optionalCount}</strong> OPTIONAL FIX
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={auditing}
                onClick={() => void handleRunAudit()}
              >
                {auditing ? 'Analyzing...' : '↻ Re-Analyze'}
              </button>
            </div>
          </div>

          {auditFilter && (
            <div className="audit-drawer" style={{ marginTop: 12 }}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>
                  {auditFilter.toUpperCase()} Resume Diagnostics (Experience, Projects &amp; Summary)
                </strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAuditFilter(null)}
                >
                  Hide ✕
                </button>
              </div>
              {(() => {
                const items = auditReport.issues.filter((i) => i.severity === auditFilter);
                if (items.length === 0) {
                  return <div className="muted-sm">No {auditFilter} issues detected.</div>;
                }
                return (
                  <div className="stack-xs">
                    {items.map((issue) => (
                      <div key={issue.id} className="audit-issue-row">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="row-wrap" style={{ gap: 6 }}>
                            <span className={`audit-dot audit-dot-${issue.severity}`} />
                            <strong style={{ fontSize: 13 }}>{issue.title}</strong>
                            <span className="pill pill-neutral-soft">{issue.section}</span>
                          </div>
                          <div className="muted-sm" style={{ marginTop: 2 }}>
                            {issue.detail}
                          </div>
                          {issue.currentText && (
                            <div className="audit-current-quote">“{issue.currentText}”</div>
                          )}
                        </div>
                        {issue.canAiFix && (
                          <button
                            type="button"
                            className="btn btn-mint btn-sm"
                            disabled={fixingIssueId !== null}
                            onClick={() => void handleApplyAuditFix(issue)}
                          >
                            <SparkleIcon size={13} />{' '}
                            {fixingIssueId === issue.id ? 'Fixing...' : 'AI Fix'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Clean Document Canvas */}
      <div className="card bre-sheet">
        {/* Personal Info & Contact */}
        <section className="bre-section bre-header-section">
          <input
            type="text"
            className="bre-name-input"
            value={fullName}
            placeholder="Your Full Name"
            onChange={(e) => {
              setFullName(e.target.value);
              setDirty(true);
            }}
          />

          <div className="bre-contact-row">
            <label className="bre-inline-icon-input">
              <MailIcon size={14} />
              <input
                type="email"
                value={email}
                placeholder="Email..."
                onChange={(e) => {
                  setEmail(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <label className="bre-inline-icon-input">
              <PhoneIcon size={14} />
              <input
                type="text"
                value={phone}
                placeholder="Phone..."
                onChange={(e) => {
                  setPhone(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <label className="bre-inline-icon-input">
              <MapPinIcon size={14} />
              <input
                type="text"
                value={locationText}
                placeholder="Location..."
                onChange={(e) => {
                  setLocationText(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
          </div>

          <div className="bre-links-grid">
            <div className="bre-link-card">
              <span className="bre-link-card-label">LinkedIn</span>
              <input
                type="url"
                value={linkedinUrl}
                placeholder="https://linkedin.com/in/..."
                onChange={(e) => {
                  setLinkedinUrl(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            <div className="bre-link-card">
              <span className="bre-link-card-label">GitHub</span>
              <input
                type="url"
                value={githubUrl}
                placeholder="https://github.com/..."
                onChange={(e) => {
                  setGithubUrl(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            <div className="bre-link-card">
              <span className="bre-link-card-label">
                <GlobeIcon size={12} /> Portfolio
              </span>
              <input
                type="url"
                value={portfolioUrl}
                placeholder="https://..."
                onChange={(e) => {
                  setPortfolioUrl(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
          </div>
        </section>

        {/* Summary */}
        <section className="bre-section">
          <h3 className="bre-section-heading">Summary</h3>
          <textarea
            className="bre-textarea"
            rows={4}
            value={summary}
            placeholder="Write a concise 2-3 sentence professional summary..."
            onChange={(e) => {
              setSummary(e.target.value);
              setDirty(true);
            }}
          />
        </section>

        {/* EDUCATION */}
        <section className="bre-section">
          <h3 className="bre-section-heading">EDUCATION</h3>
          <div className="stack-md">
            {education.map((edu, idx) => (
              <div key={edu.id} className="bre-entry">
                <div className="bre-entry-top">
                  <input
                    type="text"
                    className="bre-entry-title"
                    value={edu.institution}
                    placeholder="Institution Name"
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, institution: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                  <button
                    type="button"
                    className="bre-remove-link"
                    onClick={() => {
                      setEducation(education.filter((_, i) => i !== idx));
                      setDirty(true);
                    }}
                  >
                    Remove
                  </button>
                </div>

                <div className="bre-date-row">
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={edu.startDate || ''}
                    placeholder="Start Date (e.g. Sep 2021)"
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, startDate: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                  <span className="muted-sm">→</span>
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={edu.graduationDate}
                    placeholder="End Date (e.g. Jun 2026)"
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, graduationDate: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={edu.gpa || ''}
                    placeholder="GPA..."
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, gpa: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={edu.location || ''}
                    placeholder="Location (e.g. Edmonton, AB)"
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, location: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                </div>

                <div className="bre-inline-pair">
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={edu.degree}
                    placeholder="Degree (e.g. Bachelor of Science)"
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, degree: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={edu.field || ''}
                    placeholder="Major / Focus (e.g. Computer Science, AI focus)"
                    onChange={(e) => {
                      const next = [...education];
                      next[idx] = { ...edu, field: e.target.value };
                      setEducation(next);
                      setDirty(true);
                    }}
                  />
                </div>

                {/* Achievements / Certifications Chips */}
                <div className="bre-chip-row">
                  {(edu.achievements ?? []).map((ach, aIdx) => (
                    <span key={`${ach}-${aIdx}`} className="bre-chip">
                      {ach}
                      <button
                        type="button"
                        className="bre-chip-x"
                        onClick={() => {
                          const next = [...education];
                          next[idx] = {
                            ...edu,
                            achievements: (edu.achievements ?? []).filter((_, i) => i !== aIdx),
                          };
                          setEducation(next);
                          setDirty(true);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    className="bre-chip-input"
                    value={achievementInputs[edu.id] ?? ''}
                    placeholder="Add Achievement..."
                    onChange={(e) =>
                      setAchievementInputs((prev) => ({ ...prev, [edu.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const val = (achievementInputs[edu.id] ?? '').trim();
                        if (!val) return;
                        const next = [...education];
                        next[idx] = {
                          ...edu,
                          achievements: [...(edu.achievements ?? []), val],
                        };
                        setEducation(next);
                        setAchievementInputs((prev) => ({ ...prev, [edu.id]: '' }));
                        setDirty(true);
                      }
                    }}
                  />
                </div>

                <input
                  type="text"
                  className="bre-ghost-input"
                  value={edu.coursework || ''}
                  placeholder="Add Coursework..."
                  onChange={(e) => {
                    const next = [...education];
                    next[idx] = { ...edu, coursework: e.target.value };
                    setEducation(next);
                    setDirty(true);
                  }}
                />
              </div>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm bre-add-btn"
            onClick={() => {
              setEducation([
                ...education,
                {
                  id: `edu_${Date.now()}`,
                  institution: '',
                  degree: '',
                  field: '',
                  location: '',
                  startDate: '',
                  graduationDate: '',
                  achievements: [],
                },
              ]);
              setDirty(true);
            }}
          >
            + Education
          </button>
        </section>

        {/* EXPERIENCE */}
        <section className="bre-section">
          <h3 className="bre-section-heading">EXPERIENCE</h3>
          <div className="stack-md">
            {experience.map((exp, idx) => (
              <div key={exp.id} className="bre-entry">
                <div className="bre-entry-top">
                  <input
                    type="text"
                    className="bre-entry-title"
                    value={exp.company}
                    placeholder="Company Name"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, company: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                  <button
                    type="button"
                    className="bre-remove-link"
                    onClick={() => {
                      setExperience(experience.filter((_, i) => i !== idx));
                      setDirty(true);
                    }}
                  >
                    Remove
                  </button>
                </div>

                <div className="bre-inline-pair">
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={exp.role}
                    placeholder="Job Title"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, role: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={exp.location || ''}
                    placeholder="Location (e.g. Edmonton, AB)"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, location: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                </div>

                <div className="bre-date-row">
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={exp.startDate}
                    placeholder="Start Date"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, startDate: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                  <span className="muted-sm">→</span>
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={exp.endDate}
                    placeholder="End Date (or Present)"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, endDate: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                  <input
                    type="text"
                    className="bre-ghost-input"
                    value={exp.urlLabel || ''}
                    placeholder="Link Label (e.g. Website link, Paper link)"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, urlLabel: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                  <input
                    type="url"
                    className="bre-ghost-input"
                    value={exp.url || ''}
                    placeholder="Link URL (https://...)"
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, url: e.target.value };
                      setExperience(next);
                      setDirty(true);
                    }}
                  />
                </div>

                <div className="bre-bullets">
                  {exp.bullets.map((bullet, bIdx) => (
                    <div key={bIdx} className="bre-bullet-row">
                      <span className="bre-bullet-dot">•</span>
                      <textarea
                        rows={2}
                        className="bre-bullet-textarea"
                        value={bullet}
                        placeholder="Describe impact, metrics, and technologies..."
                        onChange={(e) => {
                          const next = [...experience];
                          const bullets = [...exp.bullets];
                          bullets[bIdx] = e.target.value;
                          next[idx] = { ...exp, bullets };
                          setExperience(next);
                          setDirty(true);
                        }}
                      />
                      <button
                        type="button"
                        className="bre-chip-x"
                        title="Remove bullet"
                        onClick={() => {
                          const next = [...experience];
                          next[idx] = {
                            ...exp,
                            bullets: exp.bullets.filter((_, i) => i !== bIdx),
                          };
                          setExperience(next);
                          setDirty(true);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => {
                      const next = [...experience];
                      next[idx] = { ...exp, bullets: [...exp.bullets, ''] };
                      setExperience(next);
                      setDirty(true);
                    }}
                  >
                    + Bullet Points
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm bre-add-btn"
            onClick={() => {
              setExperience([
                ...experience,
                {
                  id: `exp_${Date.now()}`,
                  company: '',
                  role: '',
                  location: '',
                  startDate: '',
                  endDate: 'Present',
                  bullets: [''],
                },
              ]);
              setDirty(true);
            }}
          >
            + Experience
          </button>
        </section>

        {/* PROJECTS */}
        <section className="bre-section">
          <h3 className="bre-section-heading">PROJECTS</h3>
          <div className="stack-md">
            {projects.map((proj, idx) => {
              const lines = proj.description ? proj.description.split('\n') : [''];
              return (
                <div key={proj.id} className="bre-entry">
                  <div className="bre-entry-top">
                    <input
                      type="text"
                      className="bre-entry-title"
                      value={proj.name}
                      placeholder="Project Name"
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, name: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                    <button
                      type="button"
                      className="bre-remove-link"
                      onClick={() => {
                        setProjects(projects.filter((_, i) => i !== idx));
                        setDirty(true);
                      }}
                    >
                      Remove
                    </button>
                  </div>

                  <div className="bre-date-row">
                    <input
                      type="text"
                      className="bre-ghost-input"
                      value={proj.startDate || ''}
                      placeholder="Start Date (e.g. Jan 2024)"
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, startDate: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                    <span className="muted-sm">→</span>
                    <input
                      type="text"
                      className="bre-ghost-input"
                      value={proj.endDate || ''}
                      placeholder="End Date (e.g. Sep 2025 or Present)"
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, endDate: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                    <input
                      type="text"
                      className="bre-ghost-input"
                      value={proj.organization || ''}
                      placeholder="Association / Org (e.g. University of Alberta)"
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, organization: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                  </div>

                  <div className="bre-date-row">
                    <input
                      type="text"
                      className="bre-ghost-input"
                      value={proj.urlLabel || ''}
                      placeholder="Link Label (e.g. GitHub)"
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, urlLabel: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                    <input
                      type="url"
                      className="bre-ghost-input"
                      value={proj.url || ''}
                      placeholder="Project URL (https://...)"
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, url: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                    <input
                      type="text"
                      className="bre-ghost-input"
                      value={proj.location || ''}
                      placeholder="Location..."
                      onChange={(e) => {
                        const next = [...projects];
                        next[idx] = { ...proj, location: e.target.value };
                        setProjects(next);
                        setDirty(true);
                      }}
                    />
                  </div>

                  <div className="bre-bullets">
                    {lines.map((line, lIdx) => (
                      <div key={lIdx} className="bre-bullet-row">
                        <span className="bre-bullet-dot">•</span>
                        <textarea
                          rows={2}
                          className="bre-bullet-textarea"
                          value={line}
                          placeholder="Describe project architecture and impact..."
                          onChange={(e) => {
                            const updatedLines = [...lines];
                            updatedLines[lIdx] = e.target.value;
                            const next = [...projects];
                            next[idx] = { ...proj, description: updatedLines.join('\n') };
                            setProjects(next);
                            setDirty(true);
                          }}
                        />
                        <button
                          type="button"
                          className="bre-chip-x"
                          title="Remove bullet"
                          onClick={() => {
                            const updatedLines = lines.filter((_, i) => i !== lIdx);
                            const next = [...projects];
                            next[idx] = { ...proj, description: updatedLines.join('\n') };
                            setProjects(next);
                            setDirty(true);
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => {
                        const next = [...projects];
                        next[idx] = { ...proj, description: [...lines, ''].join('\n') };
                        setProjects(next);
                        setDirty(true);
                      }}
                    >
                      + Bullet Points
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm bre-add-btn"
            onClick={() => {
              setProjects([
                ...projects,
                {
                  id: `proj_${Date.now()}`,
                  name: '',
                  description: '',
                  technologies: [],
                  urlLabel: 'GitHub',
                  url: '',
                  startDate: '',
                  endDate: 'Present',
                  organization: '',
                },
              ]);
              setDirty(true);
            }}
          >
            + Project
          </button>
        </section>

        {/* TECHNICAL SKILLS */}
        <section className="bre-section">
          <h3 className="bre-section-heading">TECHNICAL SKILLS</h3>
          <div className="stack-md">
            {skillCategories.map((cat, cIdx) => (
              <div key={`${cat.name}-${cIdx}`} className="bre-skill-group">
                <div className="bre-skill-group-title">{cat.name}</div>
                <div className="bre-chip-row">
                  {cat.items.map((skill, sIdx) => (
                    <span key={`${skill}-${sIdx}`} className="bre-chip">
                      {skill}
                      <button
                        type="button"
                        className="bre-chip-x"
                        onClick={() => {
                          const next = [...skillCategories];
                          next[cIdx] = {
                            ...cat,
                            items: cat.items.filter((_, i) => i !== sIdx),
                          };
                          setSkillCategories(next);
                          setDirty(true);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    className="bre-chip-input"
                    value={skillInputs[cIdx] ?? ''}
                    placeholder="Add skill..."
                    onChange={(e) =>
                      setSkillInputs((prev) => ({ ...prev, [cIdx]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const val = (skillInputs[cIdx] ?? '').trim();
                        if (!val) return;
                        const next = [...skillCategories];
                        next[cIdx] = { ...cat, items: [...cat.items, val] };
                        setSkillCategories(next);
                        setSkillInputs((prev) => ({ ...prev, [cIdx]: '' }));
                        setDirty(true);
                      }
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* PUBLICATIONS & CERTIFICATIONS */}
        <section className="bre-section">
          <h3 className="bre-section-heading">PUBLICATIONS &amp; CERTIFICATIONS</h3>
          <div className="stack-sm">
            {pubCerts.map((item, idx) => (
              <div key={item.id} className="bre-entry">
                <div className="bre-entry-top">
                  <input
                    type="text"
                    className="bre-entry-title"
                    value={item.title}
                    placeholder="Title / Venue (e.g. ACL SemEval 2026 (System Paper))"
                    onChange={(e) => {
                      const next = [...pubCerts];
                      next[idx] = { ...item, title: e.target.value };
                      setPubCerts(next);
                      setDirty(true);
                    }}
                  />
                  <button
                    type="button"
                    className="bre-remove-link"
                    onClick={() => {
                      setPubCerts(pubCerts.filter((_, i) => i !== idx));
                      setDirty(true);
                    }}
                  >
                    Remove
                  </button>
                </div>
                <textarea
                  rows={2}
                  className="bre-bullet-textarea"
                  value={item.description}
                  placeholder="Optional description (e.g. Top 1 (Subtask 2b) & Top 3 (Subtask 2a) globally on longitudinal valence/arousal modeling.)"
                  onChange={(e) => {
                    const next = [...pubCerts];
                    next[idx] = { ...item, description: e.target.value };
                    setPubCerts(next);
                    setDirty(true);
                  }}
                />
              </div>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm bre-add-btn"
            onClick={() => {
              setPubCerts([
                ...pubCerts,
                { id: `pub_${Date.now()}`, title: '', description: '' },
              ]);
              setDirty(true);
            }}
          >
            + Publication / Certification
          </button>
        </section>
      </div>
    </div>
  );
};
