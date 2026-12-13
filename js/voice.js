// Speech to text with the phone/browser's own recognizer (Safari and Chrome send the sound to Apple/Google for this).
// Where it is missing, the text box still works: type, or use the microphone on the phone keyboard.
const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = () => !!SR();

// onText(text so far), onEnd(error message or ''). Returns { stop, cancel }.
export function listen({ onText, onEnd }) {
  const r = new (SR())(); let err = '', dead = false;
  r.lang = 'en-US'; r.continuous = true; r.interimResults = true;
  r.onresult = e => { if (!dead) onText([...e.results].map(x => x[0].transcript.trim()).filter(Boolean).join(' ')); };
  r.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') err = 'The microphone is blocked. Allow it for this site, or use the mic on your keyboard in the box below.';
    else if (e.error === 'no-speech') err = 'I didn’t hear anything. Tap Talk and try again.';
    else if (e.error !== 'aborted') err = 'Voice didn’t work here. Use the mic on your keyboard in the box below.';
  };
  r.onend = () => { if (!dead) { dead = true; onEnd(err); } };
  r.start();
  return { stop: () => r.stop(), cancel: () => { dead = true; r.abort(); } };
}

// iPhones only allow talking back if speech was first started by a tap, so call unlock() inside the tap.
export function unlock() { try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* no voice */ } }
export function say(text) {
  try { speechSynthesis.cancel(); if (text) { const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; speechSynthesis.speak(u); } } catch { /* no voice */ }
}
