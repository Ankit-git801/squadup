// Voice input with the device's speech recogniser. Done natively because speech recognition
// inside an Android WebView is unreliable; the text is sent to the web layer over the bridge.
import { useCallback, useRef, useState } from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

/**
 * @param onText called with (text, final) for partial and final results
 * @returns { listening, start, stop, error }
 */
export function useVoiceInput(onText: (text: string, final: boolean) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef('');
  const sentFinal = useRef(false);

  const finish = useCallback(() => {
    setListening(false);
    // Always send one final message so the web layer stops showing "listening".
    if (!sentFinal.current) {
      sentFinal.current = true;
      onText(latest.current, true);
    }
  }, [onText]);

  useSpeechRecognitionEvent('result', (event) => {
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;
    latest.current = text;
    if (event.isFinal) finish();
    else onText(text, false);
  });
  useSpeechRecognitionEvent('end', finish);
  useSpeechRecognitionEvent('error', (event) => {
    if (event.error !== 'aborted' && event.error !== 'no-speech') setError('Could not hear that. Try again.');
    finish();
  });

  const start = useCallback(async () => {
    setError(null);
    latest.current = '';
    sentFinal.current = false;
    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!permission.granted) {
      setError('Microphone permission is needed for voice input.');
      finish();
      return;
    }
    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      setError('Speech recognition is not available on this device.');
      finish();
      return;
    }
    setListening(true);
    ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: false });
  }, [finish]);

  const stop = useCallback(() => ExpoSpeechRecognitionModule.stop(), []);

  return { listening, start, stop, error };
}
