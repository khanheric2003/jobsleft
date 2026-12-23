import React, { useEffect, useRef, useState } from 'react';
import type {
  CommercialLlmPreset,
  CredentialSite,
  ExtensionSyncState,
  LlmProviderType,
  MasterResume,
  SubmissionMode,
  TruthfulnessStrictness,
  UserProfile,
} from '../../shared/types.js';
import {
  getRoleAutofillPresets,
  ONBOARDING_ROLE_OPTIONS,
} from '../../shared/constants.js';
import {
  apiClient,
  type CommercialPresetInfo,
  type ConfigResponse,
  type OllamaModelInfo,
} from '../api/client.js';

interface ProfileSettingsViewProps {
  mode?: 'profile' | 'settings' | 'all';
  config: ConfigResponse | null;
  extensionSync: ExtensionSyncState | null;
  onConfigUpdated: () => Promise<void> | void;
  onMasterResumeUpdated: () => Promise<void> | void;
}

const SITE_LABELS: Record<CredentialSite, string> = {
  linkedin: 'LinkedIn',
  indeed: 'Indeed',
  glassdoor: 'Glassdoor',
  jobright: 'Jobright',
  portal: 'Local / Sample Portal',
};

export const ProfileSettingsView: React.FC<ProfileSettingsViewProps> = ({
  mode = 'all',
  config,
  extensionSync,
  onConfigUpdated,
  onMasterResumeUpdated,
}) => {
  const showSettings = mode === 'all' || mode === 'settings';
  const showProfile = mode === 'all' || mode === 'profile';
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [masterResume, setMasterResume] = useState<MasterResume | null>(null);
  const [masterSkillsText, setMasterSkillsText] = useState('');
  const [masterCertsText, setMasterCertsText] = useState('');

  const [llmProvider, setLlmProvider] = useState<LlmProviderType>('ollama');
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState('http://127.0.0.1:11434');
  const [ollamaModel, setOllamaModel] = useState('llama3.2');
  const [ollamaTimeoutMs, setOllamaTimeoutMs] = useState(15000);
  const [availableModels, setAvailableModels] = useState<OllamaModelInfo[]>([]);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [scanningModels, setScanningModels] = useState(false);
  const [scanStatusText, setScanStatusText] = useState<string | null>(null);
  const [commercialPreset, setCommercialPreset] = useState<CommercialLlmPreset>('openai');
  const [commercialBaseUrl, setCommercialBaseUrl] = useState('https://api.openai.com/v1');
  const [commercialModel, setCommercialModel] = useState('gpt-4o-mini');
  const [commercialApiKey, setCommercialApiKey] = useState('');
  const [customCommercialModelMode, setCustomCommercialModelMode] = useState(false);
  const [testingCommercialApi, setTestingCommercialApi] = useState(false);
  const [commercialTestStatus, setCommercialTestStatus] = useState<string | null>(null);
  const [defaultSubmissionMode, setDefaultSubmissionMode] = useState<SubmissionMode>('review');
  const [tailoringStrictness, setTailoringStrictness] = useState<TruthfulnessStrictness>('strict');
  const [neverClaimTermsText, setNeverClaimTermsText] = useState('');

  const configDirtyRef = useRef(false);
  const profileDirtyRef = useRef(false);
  const masterDirtyRef = useRef(false);

  function updateProfileDraft(next: UserProfile) {
    profileDirtyRef.current = true;
    setProfile(next);
  }

  function updateMasterDraft(next: MasterResume) {
    masterDirtyRef.current = true;
    setMasterResume(next);
  }

  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingMaster, setSavingMaster] = useState(false);
  const [newCustomQ, setNewCustomQ] = useState('');
  const [newCustomA, setNewCustomA] = useState('');
  const [newTargetRole, setNewTargetRole] = useState('');
  const [showAdvancedAutofill, setShowAdvancedAutofill] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([apiClient.getProfile(), apiClient.getMasterResume()])
      .then(([profileRes, resumeRes]) => {
        if (cancelled) return;
        if (!profileDirtyRef.current) {
          setProfile(profileRes.profile);
        }
        if (!masterDirtyRef.current) {
          setMasterResume(resumeRes.resume);
          setMasterSkillsText(resumeRes.resume.skills.join(', '));
          setMasterCertsText(resumeRes.resume.certifications.join('\n'));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load profile & master resume');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!config || configDirtyRef.current) return;
    setLlmProvider(config.llmProvider === 'commercial' ? 'commercial' : 'ollama');
    if (Array.isArray(config.availableModels)) {
      setAvailableModels(config.availableModels);
    }
    setOllamaBaseUrl(config.ollamaBaseUrl);
    setOllamaModel(config.ollamaModel);
    setOllamaTimeoutMs(config.ollamaTimeoutMs);
    if (config.commercialPreset) setCommercialPreset(config.commercialPreset);
    if (config.commercialBaseUrl !== undefined) setCommercialBaseUrl(config.commercialBaseUrl);
    if (config.commercialModel !== undefined) setCommercialModel(config.commercialModel);
    setDefaultSubmissionMode(config.defaultSubmissionMode);
    setTailoringStrictness(config.tailoringStrictness === 'balanced' ? 'balanced' : 'strict');
    setNeverClaimTermsText((config.neverClaimTerms ?? []).join(', '));
  }, [config]);

  const commercialPresets: CommercialPresetInfo[] = config?.commercialPresets ?? [
    {
      id: 'openai',
      label: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4o-mini',
      suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
      keyPlaceholder: 'sk-...',
    },
    {
      id: 'gemini',
      label: 'Google Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      defaultModel: 'gemini-2.5-flash',
      suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
      keyPlaceholder: 'AIza...',
    },
    {
      id: 'anthropic',
      label: 'Anthropic Claude',
      baseUrl: 'https://api.anthropic.com',
      defaultModel: 'claude-3-5-haiku-latest',
      suggestedModels: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest', 'claude-sonnet-4-20250514'],
      keyPlaceholder: 'sk-ant-...',
    },
    {
      id: 'groq',
      label: 'Groq (Fast / Free Tier)',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: 'llama-3.3-70b-versatile',
      suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen/qwen3-32b'],
      keyPlaceholder: 'gsk_...',
    },
    {
      id: 'openrouter',
      label: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'openai/gpt-4o-mini',
      suggestedModels: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku', 'google/gemini-2.5-flash'],
      keyPlaceholder: 'sk-or-v1-...',
    },
    {
      id: 'custom',
      label: 'Custom OpenAI-Compatible API',
      baseUrl: '',
      defaultModel: '',
      suggestedModels: [],
      keyPlaceholder: 'Bearer API key',
    },
  ];

  const activePresetInfo =
    commercialPresets.find((p) => p.id === commercialPreset) ?? commercialPresets[0];

  async function handleTestCommercialApi() {
    setTestingCommercialApi(true);
    setCommercialTestStatus(null);
    setError(null);
    try {
      const res = await apiClient.testCommercialLlm({
        commercialPreset,
        commercialBaseUrl: commercialBaseUrl.trim(),
        commercialModel: commercialModel.trim(),
        ...(commercialApiKey.trim() ? { commercialApiKey: commercialApiKey.trim() } : {}),
      });
      if (res.reachable) {
        setCommercialTestStatus('Connection succeeded! API key & model are working.');
      } else {
        setCommercialTestStatus(`Connection failed: ${res.error || 'Check API key, URL, and model'}`);
      }
    } catch (err) {
      setCommercialTestStatus(err instanceof Error ? err.message : 'API connection test failed.');
    } finally {
      setTestingCommercialApi(false);
    }
  }

  async function handleScanOllamaModels() {
    setScanningModels(true);
    setScanStatusText(null);
    setError(null);
    try {
      const res = await apiClient.listOllamaModels(ollamaBaseUrl);
      const nextModels = res.models ?? [];
      configDirtyRef.current = true;
      setAvailableModels(nextModels);
      if (nextModels.length > 0) {
        setCustomModelMode(false);
        if (!nextModels.some((m) => m.name === ollamaModel)) {
          setOllamaModel(nextModels[0].name);
        }
      }
      if (res.reachable) {
        setScanStatusText(
          res.models.length > 0
            ? `Found ${res.models.length} available model${res.models.length === 1 ? '' : 's'}.`
            : 'Connected to Ollama, but no models are installed yet (run `ollama pull ...`).',
        );
      } else {
        setScanStatusText(`Could not reach Ollama (${res.error || 'offline'}).`);
      }
    } catch (err) {
      setScanStatusText(err instanceof Error ? err.message : 'Failed to scan Ollama models.');
    } finally {
      setScanningModels(false);
    }
  }

  function formatModelLabel(m: OllamaModelInfo): string {
    const isDefaultModel =
      Boolean(config?.hostDefaultModel && m.name === config.hostDefaultModel) ||
      /(?:^|[:\-_])3b(?:$|[:\-_])/i.test(m.name) ||
      /^3(?:\.\d+)?B$/i.test(m.parameterSize ?? '');
    return isDefaultModel ? `${m.name}-default` : m.name;
  }

  async function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiClient.updateProfile(profile);
      profileDirtyRef.current = false;
      setProfile(res.profile);
      setBanner('Profile saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveMasterResume(event: React.FormEvent) {
    event.preventDefault();
    if (!masterResume) return;
    setSavingMaster(true);
    setError(null);
    setBanner(null);
    try {
      const skills = masterSkillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const certifications = masterCertsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiClient.updateMasterResume({
        ...masterResume,
        skills,
        certifications,
      });
      masterDirtyRef.current = false;
      setMasterResume(res.resume);
      setMasterSkillsText(res.resume.skills.join(', '));
      setMasterCertsText(res.resume.certifications.join('\n'));
      setBanner('Master resume saved and job match scores recalculated.');
      await onMasterResumeUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save master resume');
    } finally {
      setSavingMaster(false);
    }
  }

  async function handleSaveConfig(event: React.FormEvent) {
    event.preventDefault();
    setSavingConfig(true);
    setError(null);
    setBanner(null);
    try {
      const neverClaimTerms = neverClaimTermsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await apiClient.updateConfig({
        llmProvider,
        ollamaBaseUrl: ollamaBaseUrl.trim(),
        ollamaModel: ollamaModel.trim(),
        ollamaTimeoutMs: Number(ollamaTimeoutMs),
        commercialPreset,
        commercialBaseUrl: commercialBaseUrl.trim(),
        commercialModel: commercialModel.trim(),
        ...(commercialApiKey.trim() ? { commercialApiKey: commercialApiKey.trim() } : {}),
        defaultSubmissionMode,
        tailoringStrictness,
        neverClaimTerms,
      });
      configDirtyRef.current = false;
      setCommercialApiKey('');
      await onConfigUpdated();
      setBanner('Runtime AI provider & settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save runtime settings');
    } finally {
      setSavingConfig(false);
    }
  }

  if (loading) {
    return (
      <div className="card">
        <p className="muted">Loading profile &amp; settings...</p>
      </div>
    );
  }

  return (
    <div className="view-stack">
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {banner && (
        <div className="alert alert-success" role="status">
          {banner}
        </div>
      )}

      {showSettings && (
      <div className="settings-top-grid">
        <section className="card">
          <h3>Runtime AI Provider &amp; Extension Settings</h3>
          <form className="stack-form" onSubmit={handleSaveConfig}>
            {/* Provider Toggle: Ollama (Default Pi 5 / Custom) vs Commercial LLM API */}
            <div className="field">
              <span>AI Provider</span>
              <div
                role="tablist"
                aria-label="AI Provider"
                style={{
                  position: 'relative',
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  background: '#f1f5f9',
                  padding: 4,
                  borderRadius: 12,
                  gap: 4,
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={llmProvider === 'ollama'}
                  data-testid="provider-toggle-ollama"
                  onClick={() => {
                    configDirtyRef.current = true;
                    setLlmProvider('ollama');
                  }}
                  style={{
                    border: 'none',
                    borderRadius: 9,
                    padding: '9px 12px',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: llmProvider === 'ollama' ? '#ffffff' : 'transparent',
                    color: llmProvider === 'ollama' ? '#052e22' : '#64748b',
                    boxShadow: llmProvider === 'ollama' ? '0 1px 4px rgba(15, 23, 42, 0.1)' : 'none',
                    transition: 'all 0.2s ease',
                  }}
                >
                  Ollama (Default)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={llmProvider === 'commercial'}
                  data-testid="provider-toggle-commercial"
                  onClick={() => {
                    configDirtyRef.current = true;
                    setLlmProvider('commercial');
                  }}
                  style={{
                    border: 'none',
                    borderRadius: 9,
                    padding: '9px 12px',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: llmProvider === 'commercial' ? '#ffffff' : 'transparent',
                    color: llmProvider === 'commercial' ? '#052e22' : '#64748b',
                    boxShadow: llmProvider === 'commercial' ? '0 1px 4px rgba(15, 23, 42, 0.1)' : 'none',
                    transition: 'all 0.2s ease',
                  }}
                >
                  Commercial LLM API
                </button>
              </div>
            </div>

            {llmProvider === 'ollama' ? (
              <>
                <label className="field">
                  <span>Ollama Base URL</span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      type="url"
                      data-testid="settings-ollama-url"
                      style={{ flex: 1 }}
                      value={ollamaBaseUrl}
                      onChange={(e) => {
                        configDirtyRef.current = true;
                        setOllamaBaseUrl(e.target.value);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid="scan-ollama-models-btn"
                      disabled={scanningModels}
                      onClick={() => void handleScanOllamaModels()}
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {scanningModels ? 'Scanning...' : 'Scan Models'}
                    </button>
                  </div>
                  {scanStatusText && (
                    <span className="muted-sm" style={{ marginTop: 4, display: 'block' }}>
                      {scanStatusText}
                    </span>
                  )}
                  {typeof window !== 'undefined' &&
                    window.location.hostname !== '127.0.0.1' &&
                    window.location.hostname !== 'localhost' &&
                    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(ollamaBaseUrl.trim()) && (
                      <span className="muted-sm" style={{ marginTop: 4, display: 'block', color: '#065f46' }}>
                        Note: <code>127.0.0.1:11434</code> points to the server&apos;s shared Ollama. To scan
                        models on your own PC/Mac, run{' '}
                        <code>cloudflared tunnel --url http://127.0.0.1:11434 --http-host-header=localhost:11434</code>{' '}
                        and paste that URL above.
                      </span>
                    )}
                </label>

                <div className="form-grid">
                  <label className="field">
                    <span>
                      Ollama Model
                      {availableModels.length > 0 && !customModelMode && (
                        <span className="muted-sm" style={{ marginLeft: 6, fontWeight: 400 }}>
                          ({availableModels.length} available)
                        </span>
                      )}
                    </span>
                    {availableModels.length > 0 && !customModelMode ? (
                      <select
                        data-testid="settings-ollama-model"
                        value={ollamaModel}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomModelMode(true);
                            return;
                          }
                          configDirtyRef.current = true;
                          setOllamaModel(e.target.value);
                        }}
                      >
                        {!availableModels.some((m) => m.name === ollamaModel) && ollamaModel && (
                          <option value={ollamaModel}>{ollamaModel} (current)</option>
                        )}
                        {availableModels.map((m) => (
                          <option key={m.name} value={m.name}>
                            {formatModelLabel(m)}
                          </option>
                        ))}
                        <option value="__custom__">Other (enter custom model tag)...</option>
                      </select>
                    ) : (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input
                          type="text"
                          data-testid="settings-ollama-model"
                          style={{ flex: 1 }}
                          placeholder="e.g. qwen2.5:14b-instruct"
                          value={ollamaModel}
                          onChange={(e) => {
                            configDirtyRef.current = true;
                            setOllamaModel(e.target.value);
                          }}
                        />
                        {availableModels.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setCustomModelMode(false)}
                          >
                            List
                          </button>
                        )}
                      </div>
                    )}
                  </label>

                  <label className="field">
                    <span>Timeout (ms)</span>
                    <input
                      type="number"
                      min={500}
                      step={500}
                      data-testid="settings-ollama-timeout"
                      value={ollamaTimeoutMs}
                      onChange={(e) => {
                        configDirtyRef.current = true;
                        setOllamaTimeoutMs(Number(e.target.value));
                      }}
                    />
                  </label>
                </div>
              </>
            ) : (
              <>
                <div className="form-grid">
                  <label className="field">
                    <span>Commercial Provider</span>
                    <select
                      data-testid="settings-commercial-preset"
                      value={commercialPreset}
                      onChange={(e) => {
                        const nextId = e.target.value as CommercialLlmPreset;
                        const found = commercialPresets.find((p) => p.id === nextId);
                        configDirtyRef.current = true;
                        setCommercialPreset(nextId);
                        setCommercialTestStatus(null);
                        setCustomCommercialModelMode(nextId === 'custom');
                        if (found) {
                          if (found.baseUrl) setCommercialBaseUrl(found.baseUrl);
                          if (found.defaultModel) setCommercialModel(found.defaultModel);
                        }
                      }}
                    >
                      {commercialPresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Timeout (ms)</span>
                    <input
                      type="number"
                      min={5000}
                      step={1000}
                      data-testid="settings-ollama-timeout"
                      value={ollamaTimeoutMs}
                      onChange={(e) => {
                        configDirtyRef.current = true;
                        setOllamaTimeoutMs(Number(e.target.value));
                      }}
                    />
                  </label>
                </div>

                <label className="field">
                  <span>API Base URL</span>
                  <input
                    type="url"
                    data-testid="settings-commercial-url"
                    placeholder="https://api.openai.com/v1"
                    value={commercialBaseUrl}
                    onChange={(e) => {
                      configDirtyRef.current = true;
                      setCommercialBaseUrl(e.target.value);
                    }}
                  />
                </label>

                <label className="field">
                  <span>Model</span>
                  {activePresetInfo.suggestedModels.length > 0 && !customCommercialModelMode ? (
                    <select
                      data-testid="settings-commercial-model"
                      value={
                        activePresetInfo.suggestedModels.includes(commercialModel)
                          ? commercialModel
                          : commercialModel || activePresetInfo.defaultModel
                      }
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setCustomCommercialModelMode(true);
                          return;
                        }
                        configDirtyRef.current = true;
                        setCommercialModel(e.target.value);
                      }}
                    >
                      {commercialModel && !activePresetInfo.suggestedModels.includes(commercialModel) && (
                        <option value={commercialModel}>{commercialModel} (custom)</option>
                      )}
                      {activePresetInfo.suggestedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                      <option value="__custom__">Other (enter custom model name)...</option>
                    </select>
                  ) : (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="text"
                        data-testid="settings-commercial-model"
                        style={{ flex: 1 }}
                        placeholder="e.g. gpt-4o-mini, gemini-2.5-flash, claude-3-5-haiku-latest"
                        value={commercialModel}
                        onChange={(e) => {
                          configDirtyRef.current = true;
                          setCommercialModel(e.target.value);
                        }}
                      />
                      {activePresetInfo.suggestedModels.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setCustomCommercialModelMode(false)}
                        >
                          List
                        </button>
                      )}
                    </div>
                  )}
                </label>

                <label className="field">
                  <span>
                    API Key{' '}
                    <span className="muted-sm" style={{ fontWeight: 400 }}>
                      (encrypted in database, never shown again)
                    </span>
                  </span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      type="password"
                      autoComplete="new-password"
                      data-testid="settings-commercial-apikey"
                      style={{ flex: 1 }}
                      placeholder={
                        config?.hasCommercialApiKey
                          ? `Saved (${config.commercialApiKeyHint || '••••••••'}) — enter new key to replace`
                          : activePresetInfo.keyPlaceholder
                      }
                      value={commercialApiKey}
                      onChange={(e) => {
                        configDirtyRef.current = true;
                        setCommercialApiKey(e.target.value);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid="test-commercial-api-btn"
                      disabled={testingCommercialApi}
                      onClick={() => void handleTestCommercialApi()}
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {testingCommercialApi ? 'Testing...' : 'Test API'}
                    </button>
                    {config?.hasCommercialApiKey && (
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        disabled={savingConfig}
                        onClick={async () => {
                          setSavingConfig(true);
                          setError(null);
                          try {
                            await apiClient.updateConfig({ clearCommercialApiKey: true });
                            setCommercialApiKey('');
                            await onConfigUpdated();
                            setBanner('Saved API key removed.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to clear API key');
                          } finally {
                            setSavingConfig(false);
                          }
                        }}
                        style={{ whiteSpace: 'nowrap' }}
                      >
                        Clear Key
                      </button>
                    )}
                  </div>
                  {config?.hasCommercialApiKey && (
                    <span className="muted-sm" style={{ marginTop: 4, display: 'block', color: '#065f46' }}>
                      Stored securely in your account: <code>{config.commercialApiKeyHint || '••••••••'}</code>
                    </span>
                  )}
                  {commercialTestStatus && (
                    <span className="muted-sm" style={{ marginTop: 4, display: 'block' }}>
                      {commercialTestStatus}
                    </span>
                  )}
                </label>
              </>
            )}

            <label className="field">
              <span>Default Submission Mode</span>
              <select
                data-testid="settings-submission-mode"
                value={defaultSubmissionMode}
                onChange={(e) => {
                  configDirtyRef.current = true;
                  setDefaultSubmissionMode(e.target.value as SubmissionMode);
                }}
              >
                <option value="review">Review before submit (recommended)</option>
                <option value="auto">Auto-submit</option>
              </select>
            </label>

            <label className="field">
              <span>AI Tailoring Truthfulness Mode</span>
              <select
                data-testid="settings-tailoring-strictness"
                value={tailoringStrictness}
                onChange={(e) => {
                  configDirtyRef.current = true;
                  setTailoringStrictness(e.target.value as TruthfulnessStrictness);
                }}
              >
                <option value="strict">Strict — No Exaggeration (blocks unverified tools, metrics &amp; claims)</option>
                <option value="balanced">Balanced — Truthful Reframing (blocks unverified tools &amp; metrics)</option>
              </select>
            </label>

            <label className="field">
              <span>Never Claim Terms (comma-separated, optional)</span>
              <input
                type="text"
                data-testid="settings-never-claim-terms"
                placeholder="e.g. AWS, Terraform, SharePoint, SAP"
                value={neverClaimTermsText}
                onChange={(e) => {
                  configDirtyRef.current = true;
                  setNeverClaimTermsText(e.target.value);
                }}
              />
            </label>

            <div
              style={{
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                borderRadius: 10,
                padding: '10px 12px',
                fontSize: 12,
                color: '#065f46',
              }}
            >
              <strong>
                {config?.usingHostDefaultModel
                  ? `Currently using host default model (${config.hostDefaultModel || ollamaModel})`
                  : `Connected to your custom Ollama (${ollamaModel})`}
              </strong>
              <div style={{ marginTop: 4, lineHeight: 1.5 }}>
                Want stronger, faster AI tailoring? Run Ollama on your own PC/Mac (
                <code>ollama pull qwen2.5:14b-instruct</code>) and enter your reachable Ollama API
                URL above. Settings are saved privately to your account only.
              </div>
            </div>

            <div className="row-wrap" style={{ gap: 8 }}>
              <button
                type="submit"
                className="btn btn-primary"
                data-testid="save-config-btn"
                disabled={savingConfig}
              >
                {savingConfig ? 'Saving...' : 'Save Runtime Config'}
              </button>
              {config && !config.usingHostDefaultModel && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={savingConfig}
                  onClick={async () => {
                    setSavingConfig(true);
                    setError(null);
                    setBanner(null);
                    try {
                      await apiClient.updateConfig({ resetOllamaToHostDefault: true });
                      configDirtyRef.current = false;
                      await onConfigUpdated();
                      setBanner('Reset to host default Ollama model.');
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Failed to reset Ollama config');
                    } finally {
                      setSavingConfig(false);
                    }
                  }}
                >
                  Use Host Default ({config.hostDefaultModel})
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card">
          <h3>.env Credential Indicators &amp; Extension Sync</h3>
          <p className="muted small">
            Credentials are loaded strictly from your local <code>.env</code> file. Passwords are
            never exposed to the dashboard UI.
          </p>

          <div className="credentials-grid" data-testid="credentials-badges">
            {(Object.keys(SITE_LABELS) as CredentialSite[]).map((site) => {
              const configured = Boolean(config?.configuredSites?.[site]);
              return (
                <div key={site} className="credential-row">
                  <span>{SITE_LABELS[site]}</span>
                  <span
                    className={configured ? 'chip chip-matched' : 'chip chip-neutral'}
                    data-testid={`cred-badge-${site}`}
                  >
                    {configured ? 'Configured' : 'Not configured'}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="sync-box" data-testid="settings-extension-sync">
            <h4>Extension Sync State</h4>
            <dl className="sync-dl">
              <div>
                <dt>Last Seen</dt>
                <dd>
                  {extensionSync?.lastSeenAt
                    ? new Date(extensionSync.lastSeenAt).toLocaleString()
                    : 'Never connected'}
                </dd>
              </div>
              <div>
                <dt>Last Event</dt>
                <dd>{extensionSync?.lastEvent || '—'}</dd>
              </div>
              <div>
                <dt>Active Job ID</dt>
                <dd>{extensionSync?.activeJobId || '—'}</dd>
              </div>
            </dl>
          </div>
        </section>
      </div>
      )}

      {showProfile && profile && (
        <section className="card">
          <h3>Applicant Profile (Used for ATS Auto-Fill)</h3>
          <form className="stack-form" onSubmit={handleSaveProfile}>
            <div className="form-grid">
              <label className="field">
                <span>Full Name</span>
                <input
                  type="text"
                  data-testid="profile-fullname"
                  value={profile.fullName}
                  onChange={(e) => updateProfileDraft({ ...profile, fullName: e.target.value })}
                />
              </label>
              <label className="field">
                <span>First Name *</span>
                <input
                  type="text"
                  value={profile.firstName}
                  onChange={(e) => updateProfileDraft({ ...profile, firstName: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Middle Name</span>
                <input
                  type="text"
                  value={profile.middleName ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, middleName: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Last Name *</span>
                <input
                  type="text"
                  value={profile.lastName}
                  onChange={(e) => updateProfileDraft({ ...profile, lastName: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Preferred First Name</span>
                <input
                  type="text"
                  value={profile.preferredFirstName ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, preferredFirstName: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Preferred Middle Name</span>
                <input
                  type="text"
                  value={profile.preferredMiddleName ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, preferredMiddleName: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Preferred Last Name</span>
                <input
                  type="text"
                  value={profile.preferredLastName ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, preferredLastName: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Email Address *</span>
                <input
                  type="email"
                  data-testid="profile-email"
                  value={profile.email}
                  onChange={(e) => updateProfileDraft({ ...profile, email: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Phone Type</span>
                <select
                  value={profile.phoneType ?? 'Mobile'}
                  onChange={(e) => updateProfileDraft({ ...profile, phoneType: e.target.value })}
                >
                  <option value="Mobile">Mobile</option>
                  <option value="Home">Home</option>
                  <option value="Work">Work</option>
                </select>
              </label>
              <label className="field">
                <span>Phone Country Code</span>
                <input
                  type="text"
                  placeholder="+1"
                  value={profile.phoneCountryCode ?? '+1'}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, phoneCountryCode: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Phone *</span>
                <input
                  type="text"
                  value={profile.phone}
                  onChange={(e) => updateProfileDraft({ ...profile, phone: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Address Line 1 *</span>
                <input
                  type="text"
                  value={profile.addressLine1 ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, addressLine1: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Address Line 2</span>
                <input
                  type="text"
                  value={profile.addressLine2 ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, addressLine2: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Current Title</span>
                <input
                  type="text"
                  value={profile.currentTitle}
                  onChange={(e) => updateProfileDraft({ ...profile, currentTitle: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Current Company</span>
                <input
                  type="text"
                  value={profile.currentCompany}
                  onChange={(e) => updateProfileDraft({ ...profile, currentCompany: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Years of Experience</span>
                <input
                  type="number"
                  min={0}
                  value={profile.yearsOfExperience}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, yearsOfExperience: Number(e.target.value) })
                  }
                />
              </label>
              <label className="field">
                <span>City</span>
                <input
                  type="text"
                  value={profile.location.city}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      location: { ...profile.location, city: e.target.value },
                    })
                  }
                />
              </label>
              <label className="field">
                <span>State</span>
                <input
                  type="text"
                  value={profile.location.state}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      location: { ...profile.location, state: e.target.value },
                    })
                  }
                />
              </label>
              <label className="field">
                <span>Country / Region *</span>
                <input
                  type="text"
                  value={profile.location.country}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      location: { ...profile.location, country: e.target.value },
                    })
                  }
                />
              </label>
              <label className="field">
                <span>County</span>
                <input
                  type="text"
                  value={profile.location.county ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      location: { ...profile.location, county: e.target.value },
                    })
                  }
                />
              </label>
              <label className="field">
                <span>Postal Code *</span>
                <input
                  type="text"
                  value={profile.location.postalCode ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      location: { ...profile.location, postalCode: e.target.value },
                    })
                  }
                />
              </label>
              <label className="field">
                <span>Work Authorization</span>
                <input
                  type="text"
                  value={profile.workAuthorization}
                  onChange={(e) => updateProfileDraft({ ...profile, workAuthorization: e.target.value })}
                />
              </label>
              <label className="field">
                <span>LinkedIn URL</span>
                <input
                  type="url"
                  value={profile.linkedinUrl}
                  onChange={(e) => updateProfileDraft({ ...profile, linkedinUrl: e.target.value })}
                />
              </label>
              <label className="field">
                <span>GitHub URL</span>
                <input
                  type="url"
                  value={profile.githubUrl}
                  onChange={(e) => updateProfileDraft({ ...profile, githubUrl: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Portfolio URL</span>
                <input
                  type="url"
                  value={profile.portfolioUrl}
                  onChange={(e) => updateProfileDraft({ ...profile, portfolioUrl: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Exact Expected Salary ($)</span>
                <input
                  type="text"
                  placeholder="70,000"
                  value={profile.exactSalary ?? profile.desiredSalary}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      exactSalary: e.target.value,
                      desiredSalary: e.target.value,
                    })
                  }
                />
              </label>
              <label className="field">
                <span>Salary Range Min ($)</span>
                <input
                  type="text"
                  value={profile.salaryRangeMin ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, salaryRangeMin: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Salary Range Max ($)</span>
                <input
                  type="text"
                  value={profile.salaryRangeMax ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, salaryRangeMax: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Earliest Start Date</span>
                <input
                  type="text"
                  placeholder="MM/DD/YYYY"
                  value={profile.earliestStartDate ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, earliestStartDate: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Notice Period</span>
                <input
                  type="text"
                  value={profile.noticePeriod}
                  onChange={(e) => updateProfileDraft({ ...profile, noticePeriod: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Sign-up Registration Email (Workday / Taleo)</span>
                <input
                  type="email"
                  value={profile.signupEmail ?? profile.email}
                  onChange={(e) => updateProfileDraft({ ...profile, signupEmail: e.target.value })}
                />
              </label>
            </div>

            {/* Target Roles (drives Advanced Autofill presets & live job search) */}
            <div className="subcard" style={{ marginTop: 14, marginBottom: 14 }}>
              <div style={{ marginBottom: 8 }}>
                <strong style={{ fontSize: 13.5 }}>Target Roles / Preferred Positions</strong>
                <p className="muted-sm" style={{ margin: '2px 0 0' }}>
                  Select the roles you are targeting — this tailors your Advanced Autofill questions
                  below (e.g., Finance vs. Engineering vs. Business) and pre-fills Live Job Search.
                </p>
              </div>
              <div className="row-wrap" style={{ gap: 6, marginBottom: 10 }}>
                {(profile.targetRoles ?? []).map((role) => (
                  <span
                    key={role}
                    className="pill pill-mint-soft"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    {role}
                    <button
                      type="button"
                      aria-label={`Remove ${role}`}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        padding: 0,
                        fontWeight: 700,
                        color: 'inherit',
                      }}
                      onClick={() =>
                        updateProfileDraft({
                          ...profile,
                          targetRoles: (profile.targetRoles ?? []).filter((r) => r !== role),
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
                {(profile.targetRoles ?? []).length === 0 && (
                  <span className="muted-sm">No target roles selected yet.</span>
                )}
              </div>
              <div className="row-wrap" style={{ gap: 6, marginBottom: 8 }}>
                {ONBOARDING_ROLE_OPTIONS.flatMap((g) => g.roles.slice(0, 3))
                  .filter(
                    (role) =>
                      !(profile.targetRoles ?? []).some(
                        (r) => r.toLowerCase() === role.toLowerCase(),
                      ),
                  )
                  .slice(0, 10)
                  .map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        updateProfileDraft({
                          ...profile,
                          targetRoles: [...(profile.targetRoles ?? []), role],
                        })
                      }
                    >
                      + {role}
                    </button>
                  ))}
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <input
                  type="text"
                  placeholder="Add a custom role (e.g. Actuarial Analyst, Investment Banking)"
                  value={newTargetRole}
                  onChange={(e) => setNewTargetRole(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = newTargetRole.trim();
                      if (!clean) return;
                      if (!(profile.targetRoles ?? []).some((r) => r.toLowerCase() === clean.toLowerCase())) {
                        updateProfileDraft({
                          ...profile,
                          targetRoles: [...(profile.targetRoles ?? []), clean],
                        });
                      }
                      setNewTargetRole('');
                    }
                  }}
                  style={{ flex: 1, minWidth: 220 }}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const clean = newTargetRole.trim();
                    if (!clean) return;
                    if (!(profile.targetRoles ?? []).some((r) => r.toLowerCase() === clean.toLowerCase())) {
                      updateProfileDraft({
                        ...profile,
                        targetRoles: [...(profile.targetRoles ?? []), clean],
                      });
                    }
                    setNewTargetRole('');
                  }}
                >
                  + Add Role
                </button>
              </div>
            </div>

            <h4 className="subsection-heading">Education</h4>
            <div className="stack-sm">
              {(profile.education ?? []).map((edu, idx) => (
                <div key={edu.id || idx} className="subcard">
                  <div className="row-between" style={{ marginBottom: 8 }}>
                    <strong>Education {idx + 1}</strong>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        updateProfileDraft({
                          ...profile,
                          education: (profile.education ?? []).filter((_, i) => i !== idx),
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>School Name *</span>
                      <input
                        type="text"
                        value={edu.schoolName}
                        onChange={(e) => {
                          const list = [...(profile.education ?? [])];
                          list[idx] = { ...edu, schoolName: e.target.value };
                          updateProfileDraft({ ...profile, education: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Accreditation / Degree *</span>
                      <input
                        type="text"
                        value={edu.accreditation}
                        onChange={(e) => {
                          const list = [...(profile.education ?? [])];
                          list[idx] = { ...edu, accreditation: e.target.value };
                          updateProfileDraft({ ...profile, education: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>GPA</span>
                      <input
                        type="text"
                        value={edu.gpa ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.education ?? [])];
                          list[idx] = { ...edu, gpa: e.target.value };
                          updateProfileDraft({ ...profile, education: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Start Date</span>
                      <input
                        type="text"
                        placeholder="Sep 2021"
                        value={edu.startDate ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.education ?? [])];
                          list[idx] = { ...edu, startDate: e.target.value };
                          updateProfileDraft({ ...profile, education: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>End Date</span>
                      <input
                        type="text"
                        placeholder="Jun 2026"
                        value={edu.endDate ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.education ?? [])];
                          list[idx] = { ...edu, endDate: e.target.value };
                          updateProfileDraft({ ...profile, education: list });
                        }}
                      />
                    </label>
                  </div>
                  <label className="checkbox-label" style={{ marginTop: 8 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(edu.currentlyStudying)}
                      onChange={(e) => {
                        const list = [...(profile.education ?? [])];
                        list[idx] = { ...edu, currentlyStudying: e.target.checked };
                        updateProfileDraft({ ...profile, education: list });
                      }}
                    />
                    <span>I currently study here</span>
                  </label>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    updateProfileDraft({
                      ...profile,
                      education: [
                        ...(profile.education ?? []),
                        {
                          id: `edu_${Date.now()}`,
                          schoolName: '',
                          accreditation: '',
                          gpa: '',
                          startDate: '',
                          endDate: '',
                          currentlyStudying: false,
                        },
                      ],
                    })
                  }
                >
                  + Add Education
                </button>
              </div>
            </div>

            <h4 className="subsection-heading">Work Experience</h4>
            <div className="stack-sm">
              {(profile.workExperience ?? []).map((exp, idx) => (
                <div key={exp.id || idx} className="subcard">
                  <div className="row-between" style={{ marginBottom: 8 }}>
                    <strong>Work Experience {idx + 1}</strong>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        updateProfileDraft({
                          ...profile,
                          workExperience: (profile.workExperience ?? []).filter((_, i) => i !== idx),
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>Company *</span>
                      <input
                        type="text"
                        value={exp.company}
                        onChange={(e) => {
                          const list = [...(profile.workExperience ?? [])];
                          list[idx] = { ...exp, company: e.target.value };
                          updateProfileDraft({ ...profile, workExperience: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Job Title *</span>
                      <input
                        type="text"
                        value={exp.jobTitle}
                        onChange={(e) => {
                          const list = [...(profile.workExperience ?? [])];
                          list[idx] = { ...exp, jobTitle: e.target.value };
                          updateProfileDraft({ ...profile, workExperience: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Location</span>
                      <input
                        type="text"
                        value={exp.location ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.workExperience ?? [])];
                          list[idx] = { ...exp, location: e.target.value };
                          updateProfileDraft({ ...profile, workExperience: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Start Date</span>
                      <input
                        type="text"
                        placeholder="Jun 2025"
                        value={exp.startDate ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.workExperience ?? [])];
                          list[idx] = { ...exp, startDate: e.target.value };
                          updateProfileDraft({ ...profile, workExperience: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>End Date</span>
                      <input
                        type="text"
                        placeholder="May 2026"
                        value={exp.endDate ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.workExperience ?? [])];
                          list[idx] = { ...exp, endDate: e.target.value };
                          updateProfileDraft({ ...profile, workExperience: list });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Experience Summary (e.g. Website / Paper link)</span>
                      <input
                        type="text"
                        value={exp.experienceSummary ?? ''}
                        onChange={(e) => {
                          const list = [...(profile.workExperience ?? [])];
                          list[idx] = { ...exp, experienceSummary: e.target.value };
                          updateProfileDraft({ ...profile, workExperience: list });
                        }}
                      />
                    </label>
                  </div>
                  <label className="checkbox-label" style={{ margin: '8px 0' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(exp.currentlyWorking)}
                      onChange={(e) => {
                        const list = [...(profile.workExperience ?? [])];
                        list[idx] = { ...exp, currentlyWorking: e.target.checked };
                        updateProfileDraft({ ...profile, workExperience: list });
                      }}
                    />
                    <span>I currently work here</span>
                  </label>
                  <label className="field">
                    <span>Job Description</span>
                    <textarea
                      rows={4}
                      value={exp.jobDescription ?? ''}
                      onChange={(e) => {
                        const list = [...(profile.workExperience ?? [])];
                        list[idx] = { ...exp, jobDescription: e.target.value };
                        updateProfileDraft({ ...profile, workExperience: list });
                      }}
                    />
                  </label>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    updateProfileDraft({
                      ...profile,
                      workExperience: [
                        ...(profile.workExperience ?? []),
                        {
                          id: `exp_${Date.now()}`,
                          company: '',
                          jobTitle: '',
                          location: '',
                          startDate: '',
                          endDate: '',
                          currentlyWorking: false,
                          experienceSummary: '',
                          jobDescription: '',
                        },
                      ],
                    })
                  }
                >
                  + Add Work Experience
                </button>
              </div>
            </div>

            <h4 className="subsection-heading">Work Authorization &amp; EEO Demographics</h4>
            <div className="form-grid">
              <label className="field">
                <span>Countries Where You Want to Work</span>
                <input
                  type="text"
                  placeholder="Canada, United States"
                  value={(profile.workCountries ?? []).join(', ')}
                  onChange={(e) =>
                    updateProfileDraft({
                      ...profile,
                      workCountries: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
              <label className="field">
                <span>US Citizen?</span>
                <select
                  value={profile.usCitizen ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, usCitizen: e.target.value })}
                >
                  <option value="">Select...</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </label>
              <label className="field">
                <span>Legally Authorized to Work in the US?</span>
                <select
                  value={profile.usAuthorized ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, usAuthorized: e.target.value })}
                >
                  <option value="">Select...</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </label>
              <label className="field">
                <span>Will Require US Sponsorship?</span>
                <select
                  value={profile.usSponsorship ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, usSponsorship: e.target.value })
                  }
                >
                  <option value="">Select...</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </label>
              <label className="field">
                <span>Authorization Basis</span>
                <input
                  type="text"
                  placeholder="e.g. TN Visa / Canadian Citizen / F-1 OPT"
                  value={profile.authorizationBasis ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, authorizationBasis: e.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Disability Status</span>
                <select
                  value={profile.disability ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, disability: e.target.value })}
                >
                  <option value="">Prefer not to say</option>
                  <option value="No, I do not have a disability">No, I do not have a disability</option>
                  <option value="Yes, I have a disability">Yes, I have a disability</option>
                  <option value="I do not wish to answer">I do not wish to answer</option>
                </select>
              </label>
              <label className="field">
                <span>Veteran Status</span>
                <select
                  value={profile.veteran ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, veteran: e.target.value })}
                >
                  <option value="">Prefer not to say</option>
                  <option value="I am not a protected veteran">I am not a protected veteran</option>
                  <option value="I identify as one or more of the classifications of a protected veteran">
                    Protected veteran
                  </option>
                  <option value="I don't wish to answer">I don't wish to answer</option>
                </select>
              </label>
              <label className="field">
                <span>What is your gender? *</span>
                <select
                  value={profile.gender ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, gender: e.target.value })}
                >
                  <option value="">Select...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Decline to self-identify">Decline to self-identify</option>
                </select>
              </label>
              <label className="field">
                <span>Do you identify as LGBTQ+? *</span>
                <select
                  value={profile.lgbtq ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, lgbtq: e.target.value })}
                >
                  <option value="">Select...</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </label>
              <label className="field">
                <span>Are you Hispanic/Latino? *</span>
                <select
                  value={profile.hispanicLatino ?? ''}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, hispanicLatino: e.target.value })
                  }
                >
                  <option value="">Select...</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                  <option value="Decline to self-identify">Decline to self-identify</option>
                </select>
              </label>
              <label className="field">
                <span>How would you identify your race? *</span>
                <select
                  value={profile.race ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, race: e.target.value })}
                >
                  <option value="">Select...</option>
                  <option value="Asian">Asian</option>
                  <option value="Black or African American">Black or African American</option>
                  <option value="Hispanic or Latino">Hispanic or Latino</option>
                  <option value="White">White</option>
                  <option value="Two or More Races">Two or More Races</option>
                  <option value="Native American or Alaska Native">Native American or Alaska Native</option>
                  <option value="Native Hawaiian or Other Pacific Islander">
                    Native Hawaiian or Other Pacific Islander
                  </option>
                  <option value="Decline to self-identify">Decline to self-identify</option>
                </select>
              </label>
              <label className="field">
                <span>What Are Your Pronouns?</span>
                <select
                  value={profile.pronouns ?? ''}
                  onChange={(e) => updateProfileDraft({ ...profile, pronouns: e.target.value })}
                >
                  <option value="">Select...</option>
                  <option value="He/Him">He/Him</option>
                  <option value="She/Her">She/Her</option>
                  <option value="They/Them">They/Them</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </label>
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <span>How would you describe your sexual orientation? (mark all that apply) *</span>
              <div className="checkbox-row">
                {[
                  'Heterosexual / Straight',
                  'Gay',
                  'Lesbian',
                  'Bisexual',
                  'Queer',
                  'Asexual',
                  'Prefer not to say',
                ].map((opt) => {
                  const selected = (profile.sexualOrientation ?? []).includes(opt);
                  return (
                    <label key={opt} className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(e) => {
                          const current = profile.sexualOrientation ?? [];
                          const next = e.target.checked
                            ? Array.from(new Set([...current, opt]))
                            : current.filter((item) => item !== opt);
                          updateProfileDraft({ ...profile, sexualOrientation: next });
                        }}
                      />
                      <span>{opt}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <label className="field" style={{ marginTop: 12 }}>
              <span>Anything else we should know? (Used when filling custom ATS questions)</span>
              <textarea
                rows={5}
                value={profile.additionalInfo ?? ''}
                placeholder="Add details like languages, notice period, hybrid preference, AI tools experience, etc."
                onChange={(e) => updateProfileDraft({ ...profile, additionalInfo: e.target.value })}
              />
            </label>

            <div className="checkbox-row">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={profile.requiresSponsorship}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, requiresSponsorship: e.target.checked })
                  }
                />
                <span>Requires Visa Sponsorship</span>
              </label>

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={profile.willingToRelocate}
                  onChange={(e) =>
                    updateProfileDraft({ ...profile, willingToRelocate: e.target.checked })
                  }
                />
                <span>Willing to Relocate</span>
              </label>
            </div>

            {/* Optional Advanced Autofill: Niche Questions & Per-Skill Years */}
            <div className="subcard" style={{ marginTop: 12 }} data-testid="advanced-autofill-section">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <div>
                  <h4 style={{ margin: 0 }}>Advanced Autofill (Optional Niche Questions &amp; Skill Years)</h4>
                  <p className="muted-sm" style={{ margin: '2px 0 0' }}>
                    Optional overrides for niche ATS questions (e.g. per-skill years of experience, commuting,
                    Canada work auth). Leave any field blank to fall back to your main profile.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowAdvancedAutofill((prev) => !prev)}
                >
                  {showAdvancedAutofill ? 'Hide' : 'Expand'}
                </button>
              </div>

              {showAdvancedAutofill && (
                <div className="stack-sm">
                  <div className="form-grid">
                    {[
                      {
                        key: 'immigration-related support or sponsorship',
                        label: 'Immigration / Visa Sponsorship (J-1, F-1 CPT/OPT, H-1B, TN, EAD)',
                        type: 'select' as const,
                        options: ['Yes', 'No'],
                      },
                      {
                        key: 'veteran status',
                        label: 'Veteran Status (VEVRAA)',
                        type: 'select' as const,
                        options: [
                          'I am not a protected veteran',
                          'I identify as one or more of the classifications of a protected veteran',
                          "I don't wish to answer",
                        ],
                      },
                      {
                        key: 'race',
                        label: 'Race (Voluntary Self-Identification)',
                        type: 'select' as const,
                        options: [
                          'Asian',
                          'White',
                          'Black or African American',
                          'Hispanic or Latino',
                          'Native American / Alaska Native',
                          'Two or more races',
                          'Decline to self-identify',
                        ],
                      },
                      {
                        key: 'gender',
                        label: 'Gender (Voluntary Self-Identification)',
                        type: 'select' as const,
                        options: ['Male', 'Female', 'Non-binary', 'Decline to self-identify'],
                      },
                      {
                        key: 'please select your gender',
                        label: 'Voluntary Disclosures — Please select your gender (optional)',
                        type: 'select' as const,
                        options: [
                          'Male',
                          'Female',
                          'Non-binary',
                          'Prefer not to say',
                          'I decline to self-identify',
                        ],
                      },
                      {
                        key: 'legally authorized to work in canada',
                        label: 'Authorized to work in Canada (optional)',
                        type: 'select' as const,
                        options: ['Yes', 'No'],
                      },
                      {
                        key: 'comfortable commuting',
                        label: 'Comfortable commuting to job location (optional)',
                        type: 'select' as const,
                        options: ['Yes', 'No'],
                      },
                      ...getRoleAutofillPresets(
                        profile.targetRoles,
                        masterResume?.skills ?? [],
                      ).map((p) => ({
                        key: p.key,
                        label: p.label,
                        type: 'text' as const,
                        placeholder: p.placeholder,
                      })),
                    ].map((preset) => {
                      const val = profile.customAnswers?.[preset.key] ?? '';
                      const setVal = (nextVal: string) => {
                        const nextMap = { ...(profile.customAnswers ?? {}) };
                        if (nextVal.trim()) nextMap[preset.key] = nextVal;
                        else delete nextMap[preset.key];
                        updateProfileDraft({ ...profile, customAnswers: nextMap });
                      };
                      return (
                        <label key={preset.key} className="field">
                          <span>{preset.label}</span>
                          {preset.type === 'select' ? (
                            <select value={val} onChange={(e) => setVal(e.target.value)}>
                              <option value="">Use default</option>
                              {(preset.options ?? []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              placeholder={preset.placeholder}
                              value={val}
                              onChange={(e) => setVal(e.target.value)}
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>

                  {/* Quick-add chips from user's own Master Resume skills */}
                  {(masterResume?.skills ?? []).length > 0 && (
                    <div style={{ marginTop: 4 }}>
                      <span className="muted-sm" style={{ display: 'block', marginBottom: 6 }}>
                        Quick-add from your resume skills (click to pre-fill a custom experience answer):
                      </span>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        {(masterResume?.skills ?? [])
                          .filter((s) => !profile.customAnswers?.[s.toLowerCase()])
                          .slice(0, 12)
                          .map((skill) => (
                            <button
                              key={skill}
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setNewCustomQ(skill.toLowerCase());
                                if (!newCustomA) setNewCustomA('2');
                              }}
                            >
                              + {skill}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Custom Niche Q&A pairs */}
                  <div style={{ marginTop: 6 }}>
                    <strong style={{ fontSize: 12.5 }}>Custom Niche Question / Skill Overrides</strong>
                    <div className="stack-xs" style={{ marginTop: 6 }}>
                      {Object.entries(profile.customAnswers ?? {}).map(([k, v]) => (
                        <div key={k} className="row-between" style={{ gap: 8 }}>
                          <span className="pill pill-neutral-soft" style={{ flex: 1 }}>
                            <strong>{k}</strong> → {v}
                          </span>
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-sm"
                            onClick={() => {
                              const nextMap = { ...(profile.customAnswers ?? {}) };
                              delete nextMap[k];
                              updateProfileDraft({ ...profile, customAnswers: nextMap });
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="form-grid" style={{ marginTop: 8, alignItems: 'end' }}>
                      <label className="field">
                        <span>Question or Skill Keyword (e.g. Financial Modeling, Excel, React, CPA, Clearance)</span>
                        <input
                          type="text"
                          placeholder="e.g. Financial Modeling"
                          value={newCustomQ}
                          onChange={(e) => setNewCustomQ(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>Preset Answer (e.g. 4, Yes, No)</span>
                        <input
                          type="text"
                          placeholder="e.g. 4"
                          value={newCustomA}
                          onChange={(e) => setNewCustomA(e.target.value)}
                        />
                      </label>
                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            const k = newCustomQ.trim();
                            const v = newCustomA.trim();
                            if (!k || !v) return;
                            updateProfileDraft({
                              ...profile,
                              customAnswers: { ...(profile.customAnswers ?? {}), [k]: v },
                            });
                            setNewCustomQ('');
                            setNewCustomA('');
                          }}
                        >
                          + Add Override
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="actions-row">
              <button
                type="submit"
                className="btn btn-primary"
                data-testid="save-profile-btn"
                disabled={savingProfile}
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        </section>
      )}

      {showProfile && masterResume && (
        <section className="card">
          <h3>Master Resume (Baseline for Matching &amp; Tailoring)</h3>
          <form className="stack-form" onSubmit={handleSaveMasterResume}>
            <label className="field">
              <span>Resume Title / Headline</span>
              <input
                type="text"
                data-testid="master-resume-title"
                value={masterResume.title}
                onChange={(e) => updateMasterDraft({ ...masterResume, title: e.target.value })}
              />
            </label>

            <label className="field">
              <span>Summary</span>
              <textarea
                rows={4}
                data-testid="master-resume-summary"
                value={masterResume.summary}
                onChange={(e) => updateMasterDraft({ ...masterResume, summary: e.target.value })}
              />
            </label>

            <label className="field">
              <span>Skills (comma-separated)</span>
              <input
                type="text"
                data-testid="master-resume-skills"
                value={masterSkillsText}
                onChange={(e) => {
                  masterDirtyRef.current = true;
                  setMasterSkillsText(e.target.value);
                }}
              />
            </label>

            <label className="field">
              <span>Certifications (one per line)</span>
              <textarea
                rows={3}
                data-testid="master-resume-certs"
                value={masterCertsText}
                onChange={(e) => {
                  masterDirtyRef.current = true;
                  setMasterCertsText(e.target.value);
                }}
              />
            </label>

            <div className="actions-row">
              <button
                type="submit"
                className="btn btn-primary"
                data-testid="save-master-resume-btn"
                disabled={savingMaster}
              >
                {savingMaster ? 'Saving...' : 'Save Master Resume'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
};
