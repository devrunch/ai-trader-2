const HZ = 880;
const SECONDS = 0.15;

/** Browsers cap how many contexts a page may open, so one is reused. */
let context: AudioContext | undefined;

export function playAlertSound(): void {
  if (typeof AudioContext === 'undefined') return;
  context ??= new AudioContext();
  // Autoplay rules keep a context suspended until the user has interacted with the page.
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  const tone = context.createOscillator();
  tone.frequency.value = HZ;
  tone.connect(context.destination);
  tone.start();
  tone.stop(context.currentTime + SECONDS);
}
