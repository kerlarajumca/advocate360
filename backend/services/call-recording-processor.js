const { maxAudioBytes } = require('./browser-call-transcription');

function recordingProcessor(model, ai) {
  async function startTranscription(id, { summarize = false } = {}) {
    const recording = await model.claimTranscription(id, ai.available ? 'processing' : 'not_configured');
    if (!recording || !ai.available) return false;
    if (recording.audio.length > maxAudioBytes) {
      await model.transcript(id, 'too_large');
      return false;
    }
    void (async () => {
      let text;
      try {
        text = await ai.transcribe(recording.audio, recording.mime, recording.mime === 'audio/mpeg' ? 'recording.mp3' : undefined);
        if (!text) throw new Error('No speech was transcribed');
      } catch (error) {
        console.error('Call transcription failed:', error.message);
        await model.transcript(id, 'failed');
        return;
      }
      const language = await ai.detectLanguage(text).catch((error) => {
        console.error('Call language detection failed:', error.message);
        return null;
      });
      await model.transcript(id, 'saved', text, language);
      if (summarize) await model.saveSummary(id, await ai.summarize(text));
    })().catch((error) => console.error('Transcript update failed:', error.code ?? error.name));
    return true;
  }

  return startTranscription;
}

module.exports = { recordingProcessor };
