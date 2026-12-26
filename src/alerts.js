// Turn a raw STT/LLM error into something worth interrupting the user for (or null for ordinary errors).
export function classifyError(err) {
  const e = String(err || '');
  const model = (e.match(/model:\s*([\w.-]+)/i) || [])[1];
  const retry = (e.match(/retry in\s*([\dhms.]+)/i) || [])[1];
  if (/API key not valid|API_KEY_INVALID|\b(401|403)\b/i.test(e)) {
    const provider = (e.match(/\b(Gemini|Sarvam|Deepgram|Transcription|Claude|LLM) HTTP/) || [])[1];
    const name = /API key not valid|API_KEY_INVALID/i.test(e) ? 'Google' : { Gemini: 'Google', Sarvam: 'Sarvam', Deepgram: 'Deepgram', Claude: 'Anthropic' }[provider] || 'Your speech service';
    return {
      kind: 'key',
      title: 'API key rejected',
      detail: `${name} says the key is invalid or lacks access. Check it in Debrief settings. Audio is kept and will retry.`,
    };
  }
  if (/^ROOM_NO_MIC/.test(e)) {
    return {
      kind: 'mic',
      title: 'The room is not being recorded',
      detail: 'Debrief cannot use your microphone. Allow it in Settings \u2192 General \u2192 Microphone, then stop and start the recording.',
    };
  }
  if (/^MIC_SILENT/.test(e)) {
    return {
      kind: 'mic',
      title: 'Your microphone is silent',
      detail: 'Debrief has heard nothing from your microphone for a minute. Check the right microphone is chosen in Settings \u2192 General \u2192 Microphone and that your computer lets Chrome use it.',
    };
  }
  if (/\b429\b|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(e)) {
    const chunks = model || /Gemini/i.test(e) ? 'Debrief tries other models first; chunks' : 'Chunks';
    const reset = retry ? `, resets in about ${retry.replace(/\.\d+s?$/, '')}` : '';
    return {
      kind: 'quota',
      title: 'API limit reached',
      detail: `${model ? `${model}: ` : ''}free-tier limit used up${reset}. ${chunks} that still fail are kept and retried from the minutes page.`,
    };
  }
  return null;
}
