/**
 * Ends the presses that are held while what the page is about changes, such as when a restored save puts another game in the
 * table's place. A button that is on the page before and after the change is the same element, so the browser clicks it
 * when the person lets go, for a game that they never pressed it in.
 */

/** Each pointer that is down, by its `pointerId`, with what it went down on. */
const down = new Map<number, { target: EventTarget | null; pointerType: string }>();
/** The pointers whose press is over before they lift. */
const ended = new Set<number>();
/** The keys that are down, and those of them whose press is over. */
const keysDown = new Set<string>();
const keysEnded = new Set<string>();
/** The pointer that went down last, for a browser whose click doesn't name its pointer. */
let latest: number | null = null;

function drop(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

if (typeof window !== 'undefined') {
  // These run before the page's own handlers.
  const listen = <K extends keyof WindowEventMap>(type: K, listener: (event: WindowEventMap[K]) => void) =>
    window.addEventListener(type, listener, true);
  listen('pointerdown', ({ pointerId, pointerType, target }) => {
    ended.delete(pointerId);
    down.set(pointerId, { target, pointerType });
    latest = pointerId;
  });
  listen('pointerup', ({ pointerId }) => void down.delete(pointerId));
  listen('pointercancel', ({ pointerId }) => void down.delete(pointerId));
  listen('click', (event) => {
    // A click from a key or from assistive technology has no detail.
    if (event.detail === 0) return;
    const named = 'pointerId' in event && typeof event.pointerId === 'number' && event.pointerId >= 0;
    const pointer = named ? (event.pointerId as number) : latest;
    if (pointer !== null && ended.has(pointer)) drop(event);
  });
  listen('keydown', (event) => {
    if (!event.repeat) keysEnded.delete(event.key);
    keysDown.add(event.key);
    // A held Enter clicks its button again and again.
    if (keysEnded.has(event.key)) drop(event);
  });
  listen('keyup', (event) => {
    keysDown.delete(event.key);
    // Space clicks its button as it lifts, unless the event is stopped.
    if (keysEnded.delete(event.key) && event.key === ' ') event.preventDefault();
  });
  listen('blur', (event) => {
    if (event.target !== window) return;
    keysDown.clear();
    keysEnded.clear();
  });
}

/**
 * Ends every press that is under way. What the pointer went down on hears that the press was cancelled, and the click that
 * follows as it lifts never arrives. A key that is down repeats nothing and clicks nothing. The next press works as usual.
 */
export function endHeldPresses(): void {
  for (const key of keysDown) keysEnded.add(key);
  for (const [pointerId, { target, pointerType }] of [...down]) {
    ended.add(pointerId);
    target?.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType, bubbles: true }));
  }
}
