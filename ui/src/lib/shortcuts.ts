// Shared keyboard shortcuts (JOB-150), on @tanstack/react-hotkeys.
//
// Scope: a shortcut is registered by the component that owns the screen or
// overlay and is `enabled` only while it is active, so a route change or a
// closing overlay unregisters it by unmounting and no registration repeats.
// Text entry: the library skips single-key and Shift/Alt shortcuts while a
// text input, textarea, select or contenteditable has focus, and skips IME
// composition. Ctrl and Meta chords are left to the browser and OS unless a
// caller registers one on purpose. Base UI owns Escape and focus inside its
// dialogs; nothing here registers Escape globally.
import { type UseHotkeyDefinition, useHotkeys } from '@tanstack/react-hotkeys';

export function useShortcuts(defs: UseHotkeyDefinition[], enabled = true) {
  useHotkeys(defs, { enabled, ignoreInputs: 'auto', preventDefault: true, stopPropagation: false });
}
