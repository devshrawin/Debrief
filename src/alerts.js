// Turn a raw STT/LLM error into something worth interrupting the user for (or null for ordinary errors).
const NAMES = { gemini: 'Google', sarvam: 'Sarvam', deepgram: 'Deepgram', openai: 'Your speech-to-text service' };

// provider: the speech-to-text service in use (Settings). Backup keys and other models exist for Gemini only.
export function classifyError(err, provider = 'gemini') {
  const name = NAMES[provider] || NAMES.openai;
  const e = String(err || '');
  const model = (e.match(/model:\s*([\w.-]+)/i) || [])[1];
  const retry = (e.match(/retry in\s*([\dhms.]+)/i) || [])[1];
  if (/API key not valid|API_KEY_INVALID|\b(401|403)\b/i.test(e)) {
    return {
      kind: 'key',
      provider,
      title: 'API key rejected',
      detail: `${name} says the key is invalid or lacks access. Check it in Settings \u2192 ${provider === 'gemini' ? 'Get started' : 'Speech to text'}. The audio is kept and will be tried again.`,
    };
  }
  if (/^MIC_SILENT/.test(e)) {
    return {
      kind: 'mic',
      provider,
      title: 'Your microphone is silent',
      detail: 'Debrief has heard nothing from your microphone for a minute. Check the right microphone is chosen in Settings \u2192 Recording and that your computer lets Chrome use it. Other people are still being recorded.',
    };
  }
  if (/\b429\b|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(e)) {
    const reset = retry ? `, resets in about ${retry.replace(/\.\d+s?$/, '')}` : '';
    return {
      kind: 'quota',
      provider,
      title: 'API limit reached',
      detail: provider === 'gemini'
        ? `${model ? `${model}: ` : ''}free-tier limit used up${reset}. Debrief tries other models first; pieces that still fail are kept and tried again from the minutes page.`
        : `${name} says the limit is used up${reset}. Pieces that fail are kept and tried again from the minutes page.`,
    };
  }
  return null;
}
