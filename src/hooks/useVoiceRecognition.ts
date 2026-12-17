import { useCallback, useEffect, useRef, useState } from 'react';
import { SpeechLang } from '../types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface UseVoiceRecognitionOptions {
  speechLang: SpeechLang;
  onFinalTranscript: (transcript: string) => void;
}

export function useVoiceRecognition({
  speechLang,
  onFinalTranscript,
}: UseVoiceRecognitionOptions) {
  const [isSupported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const callbackRef = useRef(onFinalTranscript);
  callbackRef.current = onFinalTranscript;

  const detachRecognition = (recognition: SpeechRecognitionInstance) => {
    recognition.onstart = null;
    recognition.onend = null;
    recognition.onerror = null;
    recognition.onresult = null;
  };

  const stopListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      setIsListening(false);
      setInterimText('');
      return;
    }

    try {
      recognition.stop();
    } catch {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        detachRecognition(recognition);
        try {
          recognition.abort();
        } catch {
          // Recognition may already have stopped.
        }
      }
    }
    setIsListening(false);
    setInterimText('');
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError(
        'Voice typing is not supported in this browser. Please try Chrome or Edge.'
      );
      return;
    }

    setError(null);
    setInterimText('');
    setIsListening(false);

    const previousRecognition = recognitionRef.current;
    if (previousRecognition) {
      recognitionRef.current = null;
      detachRecognition(previousRecognition);
      try {
        previousRecognition.abort();
      } catch {
        // The previous recognition session may already have ended.
      }
    }

    if (!window.isSecureContext) {
      setError(
        'Voice typing requires a secure connection (HTTPS). Please open the site over HTTPS and try again.'
      );
      return;
    }

    let recognition: SpeechRecognitionInstance;
    try {
      recognition = new Ctor();
    } catch {
      setError('Could not initialize voice typing. Please reload and try again.');
      return;
    }

    recognition.lang = speechLang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    recognition.onstart = () => {
      if (recognitionRef.current !== recognition) return;
      setIsListening(true);
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (recognitionRef.current !== recognition) return;
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalChunk += (finalChunk ? ' ' : '') + text.trim();
        } else {
          interim += (interim ? ' ' : '') + text.trim();
        }
      }
      setInterimText(interim);
      if (finalChunk.trim()) {
        callbackRef.current(finalChunk.trim());
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (recognitionRef.current !== recognition) return;
      setIsListening(false);
      setInterimText('');
      const errorMessages: Record<string, string> = {
        'not-allowed':
          'Microphone access is blocked. Allow it in your browser or device settings, then try again.',
        'service-not-allowed':
          'Voice recognition is blocked by the browser or device settings.',
        'no-speech': 'No speech detected. Tap the microphone and speak clearly.',
        'audio-capture': 'No working microphone was found. Check your device and try again.',
        network: 'Voice recognition needs an internet connection. Check your connection and retry.',
        'language-not-supported':
          'This voice language is not supported by the browser. Choose another language and retry.',
        'bad-grammar': 'Voice recognition could not process this request. Please try again.',
      };
      if (event.error !== 'aborted') {
        setError(
          errorMessages[event.error] ??
            `Voice recognition error (${event.error}). Please try again.`
        );
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      setIsListening(false);
      setInterimText('');
    };

    try {
      recognition.start();
    } catch {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        detachRecognition(recognition);
      }
      setIsListening(false);
      setError('Could not start microphone. Please try again.');
    }
  }, [speechLang]);

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        detachRecognition(recognition);
        try {
          recognition.abort();
        } catch {
          // Recognition may already have stopped.
        }
      }
    };
  }, []);

  const toggleListening = useCallback(() => {
    if (isListening) stopListening();
    else startListening();
  }, [isListening, startListening, stopListening]);

  return {
    isSupported,
    isListening,
    interimText,
    error,
    clearError: () => setError(null),
    startListening,
    stopListening,
    toggleListening,
  };
}
