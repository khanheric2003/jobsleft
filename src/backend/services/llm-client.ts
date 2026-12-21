import crypto from 'node:crypto';
import type { CommercialLlmPreset, LlmProviderType, StoreSettings } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import { isHostOllamaUrl, withHostLlmSlot } from './llm-queue.js';

export interface CommercialPresetDefinition {
  id: CommercialLlmPreset;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  keyPlaceholder: string;
}

export const COMMERCIAL_LLM_PRESETS: Record<CommercialLlmPreset, CommercialPresetDefinition> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
    keyPlaceholder: 'sk-...',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIza...',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-3-5-haiku-latest',
    suggestedModels: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest', 'claude-sonnet-4-20250514'],
    keyPlaceholder: 'sk-ant-...',
  },
  groq: {
    id: 'groq',
    label: 'Groq (Fast / Free Tier)',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen/qwen3-32b'],
    keyPlaceholder: 'gsk_...',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    suggestedModels: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku', 'google/gemini-2.5-flash'],
    keyPlaceholder: 'sk-or-v1-...',
  },
  custom: {
    id: 'custom',
    label: 'Custom OpenAI-Compatible API',
    baseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    keyPlaceholder: 'Bearer API key',
  },
};

function getEncryptionKey(): Buffer {
  const secret =
    process.env.API_KEY_SECRET ||
    process.env.POSTGRES_PASSWORD ||
    process.env.EXTENSION_API_TOKEN ||
    'jobsleft-local-key-derivation-v1';
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptApiKey(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptApiKey(stored?: string): string {
  if (!stored) return '';
  if (!stored.startsWith('v1:')) return stored;
  const parts = stored.split(':');
  if (parts.length !== 4) return '';
  try {
    const [, ivHex, tagHex, dataHex] = parts;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function maskApiKey(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`;
}

export interface LlmRuntimeConfig {
  provider: LlmProviderType;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  apiKey?: string;
  commercialPreset?: CommercialLlmPreset;
  enabled?: boolean;
}

export function resolveLlmRuntime(
  settings: StoreSettings | undefined,
  config: AppConfig,
): LlmRuntimeConfig {
  const provider: LlmProviderType =
    settings?.llmProvider === 'commercial' ? 'commercial' : 'ollama';
  const timeoutMs = settings?.ollamaTimeoutMs || config.ollamaTimeoutMs;

  if (provider === 'commercial') {
    const preset: CommercialLlmPreset =
      settings?.commercialPreset && settings.commercialPreset in COMMERCIAL_LLM_PRESETS
        ? settings.commercialPreset
        : 'openai';
    const def = COMMERCIAL_LLM_PRESETS[preset];
    const baseUrl = (settings?.commercialBaseUrl || def.baseUrl).trim().replace(/\/+$/, '');
    const model = (settings?.commercialModel || def.defaultModel).trim();
    const apiKey = decryptApiKey(settings?.commercialApiKeyEnc);
    return {
      provider: 'commercial',
      baseUrl,
      model,
      timeoutMs: Math.max(timeoutMs, 20000),
      apiKey,
      commercialPreset: preset,
    };
  }

  return {
    provider: 'ollama',
    baseUrl: (settings?.ollamaBaseUrl || config.ollamaBaseUrl).trim().replace(/\/+$/, ''),
    model: (settings?.ollamaModel || config.ollamaModel).trim(),
    timeoutMs,
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatWithLlmOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export async function chatWithLlm(
  runtime: LlmRuntimeConfig,
  options: ChatWithLlmOptions,
): Promise<string> {
  if (runtime.enabled === false) {
    throw new Error('LLM disabled');
  }

  const effectiveTimeout = Math.max(options.timeoutMs ?? runtime.timeoutMs, 10000);
  const cleanBase = runtime.baseUrl.replace(/\/+$/, '');

  if (runtime.provider === 'commercial') {
    if (!runtime.apiKey) {
      throw new Error('Commercial LLM API key is not configured');
    }
    if (!cleanBase || !runtime.model) {
      throw new Error('Commercial LLM Base URL and model are required');
    }

    const isAnthropic =
      runtime.commercialPreset === 'anthropic' || cleanBase.includes('anthropic.com');

    if (isAnthropic) {
      const systemParts = options.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');
      const nonSystem = options.messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content }));

      const endpoint = cleanBase.endsWith('/v1/messages')
        ? cleanBase
        : cleanBase.endsWith('/v1')
          ? `${cleanBase}/messages`
          : `${cleanBase}/v1/messages`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': runtime.apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(effectiveTimeout),
        body: JSON.stringify({
          model: runtime.model,
          max_tokens: options.maxTokens ?? 1024,
          temperature: options.temperature ?? 0.2,
          ...(systemParts ? { system: systemParts } : {}),
          messages: nonSystem.length > 0 ? nonSystem : [{ role: 'user', content: 'Hello' }],
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Anthropic HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`);
      }
      const json = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (json.content ?? [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('')
        .trim();
      if (!text) throw new Error('Empty Anthropic response');
      return text;
    }

    // OpenAI-compatible path (OpenAI, Google Gemini OpenAI-compat, Groq, OpenRouter, Custom)
    const endpoint = cleanBase.endsWith('/chat/completions')
      ? cleanBase
      : `${cleanBase}/chat/completions`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${runtime.apiKey}`,
    };
    if (cleanBase.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://jobsleft.app';
      headers['X-Title'] = 'JobsLeft';
    }

    const payload: Record<string, unknown> = {
      model: runtime.model,
      messages: options.messages,
      temperature: options.temperature ?? 0.2,
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
    };
    if (options.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(effectiveTimeout),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`LLM API HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = (json.choices?.[0]?.message?.content ?? '').trim();
    if (!text) throw new Error('Empty LLM API response');
    return text;
  }

  // Default: Ollama (/api/chat)
  const response = await withHostLlmSlot(isHostOllamaUrl(cleanBase), () =>
    fetch(`${cleanBase}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(effectiveTimeout),
      body: JSON.stringify({
        model: runtime.model,
        stream: false,
        ...(options.jsonMode ? { format: 'json' } : {}),
        options: {
          ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
          ...(options.maxTokens !== undefined ? { num_predict: options.maxTokens } : {}),
        },
        messages: options.messages,
      }),
    }),
  );

  if (!response.ok) {
    throw new Error(`Ollama returned HTTP ${response.status}`);
  }

  const json = (await response.json()) as { message?: { content?: string }; response?: string };
  const text = (json.message?.content ?? json.response ?? '').trim();
  if (!text) {
    throw new Error('Empty Ollama response');
  }
  return text;
}

export async function testCommercialLlmConnection(
  runtime: LlmRuntimeConfig,
): Promise<{ reachable: boolean; error?: string }> {
  try {
    await chatWithLlm(runtime, {
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 8,
      temperature: 0,
      timeoutMs: 12000,
    });
    return { reachable: true };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : 'Commercial LLM API test failed',
    };
  }
}
