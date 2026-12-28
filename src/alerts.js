// Turn a raw STT/LLM error into something worth interrupting the user for (or null for ordinary errors).
const NAMES = { gemini: 'Google', sarvam: 'Sarvam', deepgram: 'Deepgram', claude: 'Anthropic', openai: 'Your speech service' };
const NAMED = { Gemini: 'gemini', Sarvam: 'sarvam', Deepgram: 'deepgram', Claude: 'claude', Transcription: 'openai' };
const PAGES = { gemini: 'Get started', claude: 'Minutes' };

// used: the speech-to-text service in use (Settings); a service the error names itself wins. Backup keys and other models exist for Gemini only.
export function classifyError(err, used = 'gemini') {
  const e = String(err || '');
  const badGoogleKey = /API key not valid|API_KEY_INVALID/i.test(e);
  const provider = badGoogleKey ? 'gemini' : NAMED[(e.match(/\b(Gemini|Sarvam|Deepgram|Transcription|Claude) HTTP/) || [])[1]] || used;
  const name = NAMES[provider] || NAMES.openai;
  const model = (e.match(/model:\s*([\w.-]+)/i) || [])[1];
  const retry = (e.match(/retry in\s*([\dhms.]+)/i) || [])[1];
  if (badGoogleKey || /\b(401|403)\b/.test(e)) {
    return {
      kind: 'key',
      provider,
      title: 'API key rejected',
      detail: `${name} says the key is invalid or lacks access. Check it in Settings \u2192 ${PAGES[provider] || 'Speech to text'}. The audio is kept and will be tried again.`,
    };
  }
  if (/^ROOM_NO_MIC/.test(e)) {
    return {
      kind: 'mic',
      provider,
      title: 'The room is not being recorded',
      detail: 'Debrief cannot use your microphone. Allow it in Settings \u2192 Recording, then stop and start the recording.',
    };
  }
  if (/^MIC_SILENT/.test(e)) {
    return {
      kind: 'mic',
      provider,
      title: 'Your microphone is silent',
      detail: 'Debrief has heard nothing from your microphone for a minute. Check the right microphone is chosen in Chrome\'s microphone settings and that your computer lets Chrome use it.',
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
