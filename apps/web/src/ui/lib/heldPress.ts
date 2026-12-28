/**
 * Ends the presses that are held while what the page is about changes, such as when a restored save puts another game in the
 * table's place. A button that is on the page before and after the change is the same element, so the browser clicks it
 * when the person lets go, for a game that they never pressed it in.
 */

interface Press {
  readonly target: EventTarget | null;
  readonly pointerType: string;
  /** Whether the pointer is up again. The click of a finger comes in an event of its own, after the lift. */
  lifted: boolean;
  /** Whether the press is over before its click. */
  ended: boolean;
}

/** The last press of each pointer, by its `pointerId`, until its click or another press. */
const presses = new Map<number, Press>();
/** The keys that are down, and the keys whose press is over until they come up or go down anew. */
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
    // A finger has a new ID each time, so presses that are over leave here.
    for (const [id, { lifted }] of presses) if (lifted) presses.delete(id);
    presses.set(pointerId, { target, pointerType, lifted: false, ended: false });
    latest = pointerId;
  });
  listen('pointerup', ({ pointerId }) => {
    const press = presses.get(pointerId);
    if (press) press.lifted = true;
  });
  listen('pointercancel', ({ pointerId }) => {
    // A press that ended here keeps its place, because the browser still clicks as the pointer lifts.
    if (presses.get(pointerId)?.ended !== true) presses.delete(pointerId);
  });
  listen('click', (event) => {
    // A click from a key or from assistive technology has no detail.
    if (event.detail === 0) return;
    const named = 'pointerId' in event && typeof event.pointerId === 'number' && event.pointerId >= 0;
    const pointer = named ? (event.pointerId as number) : latest;
    if (pointer === null) return;
    if (presses.get(pointer)?.ended === true) drop(event);
    presses.delete(pointer);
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
    // The page hears nothing of a key while another window or tab has the focus. A key that is still down when the person
    // comes back can repeat, and that would click a button that they pressed before they left. So its press ends here, until
    // the key comes up or goes down anew.
    for (const key of keysDown) keysEnded.add(key);
    keysDown.clear();
  });
}

/**
 * Ends every press that is under way. What the pointer went down on hears that the press was cancelled, and the click that
 * follows as it lifts never arrives. A key that is down repeats nothing and clicks nothing. The next press works as usual.
 */
export function endHeldPresses(): void {
  for (const key of keysDown) keysEnded.add(key);
  for (const [pointerId, press] of [...presses]) {
    if (press.ended) continue;
    press.ended = true;
    if (press.lifted) continue;
    const { target, pointerType } = press;
    target?.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType, bubbles: true }));
  }
}
