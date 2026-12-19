import React, { useEffect, useRef, useState } from 'react';
import type { JobPosting } from '../../shared/types.js';
import { apiClient } from '../api/client.js';
import { SparkleIcon } from './Icons.js';

interface JobFitCopilotProps {
  job: JobPosting;
  onClose: () => void;
}

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
}

export const JobFitCopilot: React.FC<JobFitCopilotProps> = ({ job, onClose }) => {
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const initializedJobRef = useRef<string | null>(null);

  async function sendQuestion(question: string, prevHistory: ChatItem[]) {
    const trimmed = question.trim();
    if (!trimmed) return;
    const nextHistory: ChatItem[] = [...prevHistory, { role: 'user', content: trimmed }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    setWarning(null);

    try {
      const res = await apiClient.askJobFitChat(job.id, {
        message: trimmed,
        history: prevHistory,
      });
      setMessages((cur) => [...cur, { role: 'assistant', content: res.reply }]);
      if (res.warning) setWarning(res.warning);
    } catch (err) {
      setMessages((cur) => [
        ...cur,
        {
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Unable to reach local Ollama.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  // Automatically ask Ollama "Tell me why this job is a good fit for me." on open (matching Jobright Orion)
  useEffect(() => {
    if (initializedJobRef.current === job.id) return;
    initializedJobRef.current = job.id;
    void sendQuestion('Tell me why this job is a good fit for me.', []);
  }, [job.id]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messages, loading]);

  return (
    <aside
      className={`fit-copilot-popup ${minimized ? 'minimized' : ''}`}
      aria-label="JobsLeft AI Fit Analysis"
      data-testid="job-fit-copilot"
    >
      <header className="fit-copilot-header" onClick={() => setMinimized((prev) => !prev)}>
        <div className="row-wrap" style={{ gap: 6 }}>
          <SparkleIcon size={15} />
          <strong style={{ fontSize: 14 }}>JobsLeft AI</strong>
          <span className="pill pill-mint-soft" style={{ fontSize: 10 }}>
            Ollama
          </span>
        </div>
        <div className="row-wrap" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="wiz-close-btn"
            onClick={() => setMinimized((prev) => !prev)}
            title={minimized ? 'Expand' : 'Minimize'}
          >
            {minimized ? '⌃' : '⌄'}
          </button>
          <button
            type="button"
            className="wiz-close-btn"
            onClick={onClose}
            title="Close"
            data-testid="fit-copilot-close"
          >
            ✕
          </button>
        </div>
      </header>

      {!minimized && (
        <>
          <div className="fit-copilot-body" ref={bodyRef}>
            {warning && (
              <div className="alert alert-warning" style={{ fontSize: 11, padding: '6px 8px' }}>
                {warning}
              </div>
            )}

            {messages.map((m, idx) => (
              <div key={idx} className={`fit-msg fit-msg-${m.role}`}>
                {m.content}
              </div>
            ))}

            {loading && (
              <div className="fit-msg fit-msg-assistant muted-sm">
                Analyzing your resume against {job.company} ({job.title}) with Ollama...
              </div>
            )}
          </div>

          <form
            className="fit-copilot-footer"
            onSubmit={(e) => {
              e.preventDefault();
              if (!loading) void sendQuestion(input, messages);
            }}
          >
            <div className="wiz-chat-input-box" style={{ padding: '7px 38px 7px 10px' }}>
              <textarea
                rows={2}
                placeholder="Ask me anything..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!loading && input.trim()) void sendQuestion(input, messages);
                  }
                }}
              />
              <button
                type="submit"
                className="wiz-chat-send-btn"
                disabled={loading || !input.trim()}
                title="Send"
              >
                {loading ? '…' : '↑'}
              </button>
            </div>
          </form>
        </>
      )}
    </aside>
  );
};
