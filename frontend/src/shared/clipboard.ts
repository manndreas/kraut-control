/**
 * Cross-context clipboard writer supporting HTTPS `navigator.clipboard` with
 * a synchronous `document.execCommand("copy")` fallback for HTTP LAN Home Assistant instances.
 */

interface FocusableElement extends Element {
  focus: (options?: FocusOptions) => void;
}

function getDeepActiveElement(): FocusableElement | null {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  if (active && typeof (active as Partial<FocusableElement>).focus === "function") {
    return active as FocusableElement;
  }
  return null;
}

function copyViaExecCommand(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false;
  }
  const body = document.body;
  if (!body) return false;
  const previouslyFocused = getDeepActiveElement();
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("aria-hidden", "true");
  textarea.tabIndex = -1;
  // Keep inside the fixed viewport at 0,0 with 16px font to prevent scroll jumps and iOS Safari auto-zoom.
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.width = "1px";
  textarea.style.height = "1px";
  textarea.style.padding = "0";
  textarea.style.border = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  textarea.style.fontSize = "16px";
  try {
    body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    // Explicit range selection is required on iOS Safari where `.select()` alone ignores readonly textareas.
    textarea.setSelectionRange(0, textarea.value.length);
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    textarea.remove();
    // Restore focus after detaching the temporary textarea so keyboard users stay on the trigger control.
    if (
      previouslyFocused &&
      previouslyFocused !== body &&
      previouslyFocused !== document.documentElement &&
      previouslyFocused.isConnected
    ) {
      try {
        previouslyFocused.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration errors in restricted frames or custom elements.
      }
    }
  }
}

export async function writeTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined") {
    try {
      const clipboard = navigator.clipboard;
      if (clipboard && typeof clipboard.writeText === "function") {
        await clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to execCommand fallback on HTTP / restricted clipboard permissions.
    }
  }
  return copyViaExecCommand(text);
}
