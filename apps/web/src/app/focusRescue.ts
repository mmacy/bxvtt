import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Gives the keyboard a place to go on from when a question's whole card leaves the screen, because the person answered it or
 * because it ended while focus was on it: the page's main part, unless focus has gone somewhere else.
 *
 * @returns A function that the card calls when the person answers.
 */
export function useFocusAfterAnswer(): () => void {
  const answered = useRef(false);
  useLayoutEffect(
    () => () => {
      // The card is still on the page here.
      const focused = document.activeElement;
      window.requestAnimationFrame(() => {
        if (!answered.current && focused?.isConnected !== false) return;
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('main')?.focus();
      });
    },
    [],
  );
  return useCallback(() => {
    answered.current = true;
  }, []);
}

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea';

/** Where focus was when it last moved inside the container: the element and, for a list row, where it stood. */
interface Placement {
  element: Element;
  /** The nearest `section` around the element, or the container. */
  section: Element;
  list: Element | null;
  row: number;
}

const HEADING = 'h1, h2, h3, h4';

/** The heading to focus when a section has nothing else: its own, the container's, or the next one after it. */
function headingFor(section: Element, root: Element): HTMLElement | null {
  const own = section.isConnected ? section.querySelector<HTMLElement>(HEADING) : null;
  if (own !== null) return own;
  const inside = root.querySelector<HTMLElement>(HEADING);
  if (inside !== null) return inside;
  for (let next = root.nextElementSibling; next !== null; next = next.nextElementSibling) {
    const heading = next.matches(HEADING) ? (next as HTMLElement) : next.querySelector<HTMLElement>(HEADING);
    if (heading !== null) return heading;
  }
  return null;
}

/** The first control in an element that a keyboard user can reach, or `null`. */
function firstControl(root: Element | undefined): HTMLElement | null {
  return root?.querySelector<HTMLElement>(FOCUSABLE) ?? null;
}

/**
 * Keeps keyboard focus on the page when the control that has it goes away, such as a row's button after the row
 * is removed. The browser drops focus on the page body, and a keyboard or switch user has to find their place
 * again. Focus moves to the first control of the row that takes the removed row's place, or of the row before it
 * when the last row went, or to the section's heading when nothing is left in the list. A control that isn't in a
 * list row (a banner's Close button, say) hands focus to the section's first control, or its heading when it
 * has none. A section that went away entirely hands focus to the next heading.
 *
 * @param follow - Finds a better place for the control that went, such as the row that its person moved to. `null` leaves
 * the places above. Pass a function that stays the same between renders.
 * @returns A ref callback for a container that stays on screen while the control goes, such as a card or a panel
 * section.
 */
export function useFocusRescue(
  follow?: (lost: Element) => HTMLElement | null,
): (element: HTMLElement | null) => void {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (root === null) return undefined;
    let placement: Placement | null = null;

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const item = target.closest('li');
      const list = item !== null && root.contains(item) ? item.parentElement : null;
      placement = {
        element: target,
        section: target.closest('section') ?? root,
        list,
        row: item === null || list === null ? -1 : Array.from(list.children).indexOf(item),
      };
    };

    const rescue = () => {
      if (placement === null || placement.element.isConnected) return;
      const lost = placement;
      placement = null;
      // Focus went somewhere on purpose, or the whole container went with the control.
      if (!root.isConnected) return;
      const active = document.activeElement;
      // A dialog around the container takes the focus that the control dropped, which nobody chose.
      if (active !== null && !active.contains(root)) return;
      if (active === root) return;
      let target = follow?.(lost.element) ?? null;
      if (target !== null) return target.focus();
      if (lost.list !== null && lost.list.isConnected && lost.row >= 0) {
        const rows = Array.from(lost.list.children).filter((child) => child.tagName === 'LI');
        target = firstControl(rows[Math.min(lost.row, rows.length - 1)]);
      } else if (lost.row < 0) {
        target = firstControl(lost.section.isConnected ? lost.section : undefined);
      }
      if (target === null) {
        target = headingFor(lost.section, root);
        if (target !== null) target.tabIndex = -1;
      }
      target?.focus();
    };

    root.addEventListener('focusin', onFocusIn);
    const observer = new MutationObserver(rescue);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener('focusin', onFocusIn);
      observer.disconnect();
    };
  }, [root, follow]);
  return setRoot;
}
