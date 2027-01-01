import {useEffect} from 'react';

const MIN_KEYBOARD_INSET = 80;
const COMPACT_VIEWPORT_HEIGHT = 360;

// The search box in AIKit's @ popup is portaled outside ChatContainer.
// Track the visible area regardless of which of the two inputs has focus.
export function useChatViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const {body} = document;
    let frame = 0;
    const reset = () => {
      body.removeAttribute('data-chat-keyboard');
      body.style.removeProperty('--chat-viewport-height');
      body.style.removeProperty('--chat-viewport-top');
    };
    const update = () => {
      frame = 0;
      // Ignore browser chrome and pinch zoom. When the layout itself resizes,
      // CSS already fits the chat to 100dvh.
      if (window.innerHeight - viewport.height * viewport.scale < MIN_KEYBOARD_INSET) {
        reset();
        return;
      }
      body.dataset.chatKeyboard = viewport.height < COMPACT_VIEWPORT_HEIGHT ? 'compact' : 'open';
      body.style.setProperty('--chat-viewport-height', `${viewport.height}px`);
      body.style.setProperty('--chat-viewport-top', `${Math.max(0, viewport.offsetTop)}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      reset();
    };
  }, []);
}
