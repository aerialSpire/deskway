export const MIN_SIDEBAR_WIDTH = 180;
export const sidebarWidth = (width, available = Infinity) =>
  Math.max(MIN_SIDEBAR_WIDTH, Math.min(480, available, width));

// Hold the workspace allocation through the entire fold, including reversals.
export function sidebarMotion(workspace, sidebar, controls) {
  let widthMotion, controlMotions = [];
  function stopControlMotions() {
    for (const motion of controlMotions) motion.cancel();
    controlMotions = [];
  }

  function finishWidthMotion() {
    const motion = widthMotion;
    widthMotion = undefined;
    motion?.cancel();
    stopControlMotions();
    workspace.style.removeProperty('--held-sidebar-width');
    workspace.removeAttribute('data-sidebar-motion');
  }

  function change(animated, draw) {
    const start = animated && getComputedStyle(sidebar).flexBasis;
    // Keep the original allocation even when a second press reverses the motion.
    if (animated && !widthMotion) {
      workspace.style.setProperty('--held-sidebar-width', start);
      workspace.setAttribute('data-sidebar-motion', '');
    }
    widthMotion?.cancel();
    stopControlMotions();
    draw();
    if (animated) {
      const end = getComputedStyle(sidebar).flexBasis;
      const timing = { duration: 240, easing: 'cubic-bezier(.2, .7, .25, 1)' };
      const motion = widthMotion = sidebar.animate({ flexBasis: [start, end] }, timing);
      controlMotions = controls.filter((button) => !button.hidden).map((button) => button.animate({ opacity: [1, .35, 1] }, timing));
      const finish = () => { if (widthMotion === motion) finishWidthMotion(); };
      motion.finished.then(finish, finish);
    } else finishWidthMotion();
  }
  return { change, finish: finishWidthMotion };
}
