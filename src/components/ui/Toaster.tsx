import { memo } from 'react';
import { Bounce, Slide, ToastContainer } from 'react-toastify';
import { useTheme, type ThemeId } from '@/themes/theme';

// How a notification comes in, per theme. Kept here rather than read from CSS
// with getComputedStyle, which forced a full style recalculation on every App render.
const MOTION: Record<ThemeId, typeof Bounce> = { classic: Bounce, minimal: Slide, console: Slide };

/**
 * Where notifications appear (`toast.success(...)` and the rest, from anywhere). The card's look
 * is the theme's (ui.css .ui-toast, --ui-toast-* tokens); so is the way it comes in.
 */
function Toaster() {
  const theme = useTheme();
  return (
    <ToastContainer
      className="ui-toaster"
      position="bottom-right"
      autoClose={4000}
      newestOnTop={false}
      closeOnClick
      pauseOnFocusLoss
      draggable
      pauseOnHover
      theme="dark"
      transition={MOTION[theme]}
      toastClassName={(context) => `ui-toast ui-toast--${context?.type ?? 'default'}`}
      bodyClassName={() => 'ui-toast-body'}
    />
  );
}

export default memo(Toaster);
