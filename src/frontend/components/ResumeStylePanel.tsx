import React from 'react';
import type { ResumeStyleConfig } from '../../shared/types.js';

export const DEFAULT_RESUME_STYLE_CONFIG: ResumeStyleConfig = {
  template: 'centered',
  presetStyle: 'classic-ats',
  embeddedLinks: true,
  accentColor: '#000000',
  fontFamily: 'Helvetica',
  nameSize: 17.5,
  sectionHeaderSize: 9.2,
  subHeaderSize: 8.9,
  bodyTextSize: 8.2,
  dateFormat: 'MMM YYYY',
  bulletIcon: '•',
  hideDivider: false,
  headerAlignment: 'center',
  educationOrder: 'institution-first',
  skillsLayout: 'grouped',
  sectionSpacing: 2.5,
  entrySpacing: 2,
  lineSpacing: 0.45,
  topBottomMargin: 22,
  sideMargin: 22,
  alignJustify: false,
};

interface ResumeStylePanelProps {
  config: ResumeStyleConfig;
  onChange: (next: ResumeStyleConfig) => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (val: number) => void;
}

const SliderNumberRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = 'pt',
  onChange,
}) => (
  <div className="style-slider-row">
    <div className="row-between">
      <span className="style-field-label">{label}</span>
      <div className="style-num-wrap">
        <input
          type="number"
          className="style-num-input"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) onChange(parsed);
          }}
        />
        <span className="muted-sm">{unit}</span>
      </div>
    </div>
    <input
      type="range"
      className="style-range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  </div>
);

export const ResumeStylePanel: React.FC<ResumeStylePanelProps> = ({ config, onChange }) => {
  const patch = (partial: Partial<ResumeStyleConfig>) => onChange({ ...config, ...partial });

  return (
    <div className="style-studio stack-lg" data-testid="resume-style-panel">
      {/* 1. ATS-friendly Resume Template */}
      <div className="style-group">
        <h4>ATS-friendly Resume Template</h4>
        <div className="template-pill-grid">
          {(
            [
              { id: 'centered', label: 'Centered', recommended: true },
              { id: 'standard', label: 'Standard' },
              { id: 'compact', label: 'Compact' },
              { id: 'structured', label: 'Structured' },
              { id: 'split', label: 'Split' },
            ] as const
          ).map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className={`template-card-btn ${config.template === tpl.id ? 'active' : ''}`}
              onClick={() => {
                const extra: Partial<ResumeStyleConfig> =
                  tpl.id === 'compact'
                    ? { topBottomMargin: 18, sideMargin: 18, sectionSpacing: 1.5, entrySpacing: 1.5 }
                    : tpl.id === 'standard' || tpl.id === 'structured'
                      ? { headerAlignment: 'left' }
                      : tpl.id === 'centered'
                        ? { headerAlignment: 'center', topBottomMargin: 22, sideMargin: 22 }
                        : {};
                patch({ template: tpl.id, ...extra });
              }}
            >
              <span>{tpl.label}</span>
              {'recommended' in tpl && tpl.recommended && (
                <span className="pill pill-mint-soft">Recommended</span>
              )}
            </button>
          ))}
        </div>

        <div className="style-stack-fields" style={{ marginTop: 12 }}>
          <label className="field">
            <span>Style Preset</span>
            <select
              data-testid="resume-style-select"
              value={config.presetStyle}
              onChange={(e) => {
                const next = e.target.value as ResumeStyleConfig['presetStyle'];
                patch({
                  presetStyle: next,
                  fontFamily: next === 'executive-serif' ? 'Times-Roman' : 'Helvetica',
                  accentColor:
                    next === 'modern-accent'
                      ? '#0f4c5c'
                      : next === 'executive-serif'
                        ? '#1e293b'
                        : '#000000',
                });
              }}
            >
              <option value="classic-ats">Classic ATS (Sample Format)</option>
              <option value="modern-accent">Modern Accent</option>
              <option value="executive-serif">Executive Serif</option>
            </select>
          </label>

          <label className="field">
            <span>Contact Links</span>
            <select
              data-testid="resume-links-select"
              value={config.embeddedLinks ? 'embedded' : 'full'}
              onChange={(e) => patch({ embeddedLinks: e.target.value === 'embedded' })}
            >
              <option value="embedded">Embedded Link Text (LinkedIn | GitHub)</option>
              <option value="full">Full URLs</option>
            </select>
          </label>
        </div>
      </div>

      {/* 2. Accent Color */}
      <div className="style-group">
        <h4>Accent Color</h4>
        <div className="row-wrap">
          <input
            type="color"
            value={config.accentColor}
            onChange={(e) => patch({ accentColor: e.target.value })}
            aria-label="Accent color picker"
            style={{ width: 42, height: 34, padding: 2, border: '1px solid var(--border)', borderRadius: 8 }}
          />
          <input
            type="text"
            className="input"
            style={{ width: 120 }}
            value={config.accentColor}
            onChange={(e) => patch({ accentColor: e.target.value })}
            aria-label="Accent color hex"
          />
          {['#000000', '#0f4c5c', '#1e3a8a', '#065f46', '#334155'].map((hex) => (
            <button
              key={hex}
              type="button"
              className="color-swatch"
              style={{ background: hex }}
              title={hex}
              onClick={() => patch({ accentColor: hex })}
            />
          ))}
        </div>
      </div>

      {/* 3. Font */}
      <div className="style-group">
        <h4>Font</h4>
        <div className="style-stack-fields">
          <label className="field">
            <span>Font Family</span>
            <select
              value={config.fontFamily}
              onChange={(e) =>
                patch({ fontFamily: e.target.value as ResumeStyleConfig['fontFamily'] })
              }
            >
              <option value="Helvetica">Helvetica (Clean Sans-Serif)</option>
              <option value="Times-Roman">Times New Roman (Classic Serif)</option>
              <option value="Courier">Courier (Monospace)</option>
            </select>
          </label>
          <SliderNumberRow
            label="Name"
            value={config.nameSize}
            min={12}
            max={26}
            step={0.5}
            onChange={(v) => patch({ nameSize: v })}
          />
          <SliderNumberRow
            label="Section Headers"
            value={config.sectionHeaderSize}
            min={8}
            max={14}
            step={0.2}
            onChange={(v) => patch({ sectionHeaderSize: v })}
          />
          <SliderNumberRow
            label="Sub-Headers"
            value={config.subHeaderSize}
            min={7.5}
            max={12}
            step={0.1}
            onChange={(v) => patch({ subHeaderSize: v })}
          />
          <SliderNumberRow
            label="Body Text"
            value={config.bodyTextSize}
            min={7}
            max={11}
            step={0.1}
            onChange={(v) => patch({ bodyTextSize: v })}
          />
        </div>
      </div>

      {/* 4. Content Style */}
      <div className="style-group">
        <h4>Content Style</h4>
        <div className="form-grid">
          <label className="field">
            <span>Date Format</span>
            <select
              value={config.dateFormat}
              onChange={(e) =>
                patch({ dateFormat: e.target.value as ResumeStyleConfig['dateFormat'] })
              }
            >
              <option value="MMM YYYY">MMM YYYY (Jun 2025)</option>
              <option value="MM/YYYY">MM/YYYY (06/2025)</option>
              <option value="YYYY">YYYY (2025)</option>
            </select>
          </label>
          <label className="field">
            <span>Bullet Icon</span>
            <select
              value={config.bulletIcon}
              onChange={(e) =>
                patch({ bulletIcon: e.target.value as ResumeStyleConfig['bulletIcon'] })
              }
            >
              <option value="•">• Filled Dot</option>
              <option value="–">– En Dash</option>
              <option value="▪">▪ Square</option>
              <option value="▸">▸ Arrow</option>
            </select>
          </label>
        </div>
        <label className="checkbox-label" style={{ marginTop: 8 }}>
          <input
            type="checkbox"
            checked={config.hideDivider}
            onChange={(e) => patch({ hideDivider: e.target.checked })}
          />
          <span>Hide Divider</span>
        </label>
      </div>

      {/* 5. Layout */}
      <div className="style-group">
        <h4>Layout</h4>
        <div className="style-stack-fields">
          <div>
            <div className="style-field-label" style={{ marginBottom: 6 }}>
              Header Alignment
            </div>
            <div className="ats-mode-switch" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
              {(['left', 'center', 'right'] as const).map((align) => (
                <button
                  key={align}
                  type="button"
                  className={`ats-mode-btn ${config.headerAlignment === align ? 'active' : ''}`}
                  onClick={() => patch({ headerAlignment: align })}
                >
                  {align.charAt(0).toUpperCase() + align.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="style-field-label" style={{ marginBottom: 6 }}>
              Show Education By
            </div>
            <div className="ats-mode-switch">
              <button
                type="button"
                className={`ats-mode-btn ${config.educationOrder === 'degree-first' ? 'active' : ''}`}
                onClick={() => patch({ educationOrder: 'degree-first' })}
              >
                Degree → Institution name
              </button>
              <button
                type="button"
                className={`ats-mode-btn ${config.educationOrder === 'institution-first' ? 'active' : ''}`}
                onClick={() => patch({ educationOrder: 'institution-first' })}
              >
                Institution name → Degree
              </button>
            </div>
          </div>

          <label className="field">
            <span>Skills Layout</span>
            <select
              value={config.skillsLayout}
              onChange={(e) =>
                patch({ skillsLayout: e.target.value as ResumeStyleConfig['skillsLayout'] })
              }
            >
              <option value="grouped">Grouped Categories (Sample Format)</option>
              <option value="inline">Inline Comma-Separated</option>
              <option value="two-column">Two Columns</option>
            </select>
          </label>
        </div>
      </div>

      {/* 6. Spacing & Margin (sliders + number inputs) */}
      <div className="style-group">
        <h4>Spacing &amp; Margin</h4>
        <div className="style-stack-fields">
          <SliderNumberRow
            label="Section Spacing"
            value={config.sectionSpacing}
            min={0}
            max={16}
            step={0.5}
            onChange={(v) => patch({ sectionSpacing: v })}
          />
          <SliderNumberRow
            label="Entry Spacing"
            value={config.entrySpacing}
            min={0}
            max={12}
            step={0.5}
            onChange={(v) => patch({ entrySpacing: v })}
          />
          <SliderNumberRow
            label="Line Spacing"
            value={config.lineSpacing}
            min={0}
            max={4}
            step={0.05}
            onChange={(v) => patch({ lineSpacing: v })}
          />
          <SliderNumberRow
            label="Top & Bottom Margin"
            value={config.topBottomMargin}
            min={12}
            max={60}
            step={1}
            onChange={(v) => patch({ topBottomMargin: v })}
          />
          <SliderNumberRow
            label="Side Margins"
            value={config.sideMargin}
            min={12}
            max={60}
            step={1}
            onChange={(v) => patch({ sideMargin: v })}
          />
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={config.alignJustify}
              onChange={(e) => patch({ alignJustify: e.target.checked })}
            />
            <span>Align Text Left &amp; Right (Justify)</span>
          </label>
        </div>
      </div>

      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => onChange(DEFAULT_RESUME_STYLE_CONFIG)}
      >
        Reset to Sample Format Defaults
      </button>
    </div>
  );
};
