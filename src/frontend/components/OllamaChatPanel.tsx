import React, { useEffect, useState } from 'react';
import { RESUME_SECTION_KEYS } from '../../shared/constants.js';
import type {
  ResumeChatMessage,
  ResumeSectionKey,
  SuggestedSectionEdit,
  TailoredResume,
} from '../../shared/types.js';
import { apiClient } from '../api/client.js';

interface OllamaChatPanelProps {
  jobId: string;
  tailoredResume: TailoredResume;
  onTailoredResumeUpdated: (next: TailoredResume) => void;
  onAdjustInEditor: (suggestion: SuggestedSectionEdit) => void;
}

const SECTION_LABELS: Record<ResumeSectionKey, string> = {
  summary: 'Summary',
  skills: 'Skills',
  experience: 'Experience',
  education: 'Education',
  projects: 'Projects',
  certifications: 'Certifications',
};

export const OllamaChatPanel: React.FC<OllamaChatPanelProps> = ({
  jobId,
  tailoredResume,
  onTailoredResumeUpdated,
  onAdjustInEditor,
}) => {
  const [targetSection, setTargetSection] = useState<ResumeSectionKey>('summary');
  const [instruction, setInstruction] = useState('');
  const [asking, setAsking] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [fallbackWarning, setFallbackWarning] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    setFallbackWarning(null);
    setChatError(null);
    setStatusNotice(null);
  }, [jobId]);

  async function handleAskOllama(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = instruction.trim();
    if (!trimmed) {
      setChatError('Please enter an instruction for how to tailor the selected section.');
      return;
    }

    setAsking(true);
    setChatError(null);
    setStatusNotice(null);
    setFallbackWarning(null);
    try {
      const res = await apiClient.chatTailorResume(jobId, {
        targetSection,
        instruction: trimmed,
      });
      if (res.fallbackUsed) {
        setFallbackWarning(
          res.warning ||
            'Ollama was unavailable or returned an unexpected format. Generated a deterministic keyword-based suggestion instead.',
        );
      }
      onTailoredResumeUpdated(res.tailoredResume);
      setInstruction('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to request tailoring suggestion');
    } finally {
      setAsking(false);
    }
  }

  async function handleApplySuggestion(msg: ResumeChatMessage) {
    if (!msg.suggestedEdit) return;
    setApplyingId(msg.id);
    setChatError(null);
    setStatusNotice(null);
    try {
      const res = await apiClient.applyResumeSuggestion(jobId, {
        chatMessageId: msg.id,
        suggestedEdit: msg.suggestedEdit,
        note: `Applied AI suggestion to ${msg.targetSection}`,
      });
      onTailoredResumeUpdated(res.tailoredResume);
      setStatusNotice(`Applied suggestion to "${msg.targetSection}" (now v${res.tailoredResume.version}).`);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to apply suggestion');
    } finally {
      setApplyingId(null);
    }
  }

  function handleAdjustClick(suggestion: SuggestedSectionEdit) {
    onAdjustInEditor(suggestion);
    setStatusNotice(
      `Loaded suggested "${suggestion.targetSection}" into the direct editor draft. Review/edit and click "Save Changes" to create a new version.`,
    );
  }

  const chatHistory = tailoredResume.chatHistory ?? [];

  return (
    <aside className="card chat-panel" data-testid="ollama-chat-panel">
      <div className="card-header-compact">
        <h3>Ollama Tailoring Assistant</h3>
        <p className="muted small">
          Choose a resume section and describe the change you want. Apply directly or load into the
          editor to adjust first.
        </p>
      </div>

      {fallbackWarning && (
        <div
          className="alert alert-warning"
          role="status"
          data-testid="ollama-fallback-banner"
        >
          <strong>Offline Fallback Active:</strong> {fallbackWarning}
        </div>
      )}

      {chatError && (
        <div className="alert alert-error" role="alert">
          {chatError}
        </div>
      )}

      {statusNotice && (
        <div className="alert alert-success" role="status">
          {statusNotice}
        </div>
      )}

      <form className="chat-form" onSubmit={handleAskOllama}>
        <label className="field">
          <span>Target Section</span>
          <select
            data-testid="chat-section-select"
            value={targetSection}
            onChange={(e) => setTargetSection(e.target.value as ResumeSectionKey)}
          >
            {RESUME_SECTION_KEYS.map((key) => (
              <option key={key} value={key}>
                {SECTION_LABELS[key]}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Tailoring Instruction</span>
          <textarea
            rows={3}
            data-testid="chat-instruction-input"
            placeholder="e.g., Emphasize distributed TypeScript APIs, PostgreSQL optimization, and Playwright testing..."
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
        </label>

        <button
          type="submit"
          className="btn btn-primary"
          data-testid="ask-ollama-btn"
          disabled={asking}
        >
          {asking ? 'Asking Ollama...' : 'Ask Ollama'}
        </button>
      </form>

      <div className="chat-history" data-testid="chat-history-list">
        {chatHistory.length === 0 ? (
          <p className="muted small">No tailoring messages yet for this job.</p>
        ) : (
          chatHistory.map((msg) => (
            <div
              key={msg.id}
              className={`chat-message chat-role-${msg.role}`}
              data-testid={`chat-msg-${msg.id}`}
            >
              <div className="chat-msg-meta">
                <strong>{msg.role === 'user' ? 'You' : 'Assistant'}</strong>
                <span className="meta-badge">{msg.targetSection}</span>
                {msg.fallbackUsed && <span className="badge-warning">Fallback</span>}
                {msg.applied && <span className="badge-applied">Applied</span>}
              </div>

              <p className="chat-msg-text">{msg.message}</p>

              {msg.suggestedEdit && (
                <div className="suggestion-card" data-testid="suggested-edit-card">
                  <div className="suggestion-header">
                    <strong>Suggested {SECTION_LABELS[msg.suggestedEdit.targetSection]}</strong>
                  </div>
                  {msg.suggestedEdit.rationale && (
                    <p className="muted small">{msg.suggestedEdit.rationale}</p>
                  )}
                  <pre className="suggestion-preview">{msg.suggestedEdit.previewText}</pre>

                  <div className="actions-row">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-testid="apply-suggestion-btn"
                      disabled={applyingId === msg.id}
                      onClick={() => handleApplySuggestion(msg)}
                    >
                      {applyingId === msg.id
                        ? 'Applying...'
                        : msg.applied
                          ? 'Apply Again'
                          : 'Apply Suggestion'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid="adjust-suggestion-btn"
                      onClick={() => handleAdjustClick(msg.suggestedEdit!)}
                    >
                      Adjust in Editor
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
