/*
 * Coreframe page guard.
 *
 * Makes the website hard to poke at from the browser: developer tools and "view source" shortcuts
 * are blocked, nothing is printed to the console, and if developer tools are opened anyway the page
 * hides itself until they are closed. This is a deterrent on top of the real protection, which is
 * on the server (every payment, login and bot action is checked there).
 */
(() => {
  'use strict';

  // Nothing useful in the console
  const quiet = () => {};
  for (const name of ['log', 'info', 'warn', 'error', 'debug', 'table', 'dir', 'dirxml', 'trace', 'group', 'groupCollapsed', 'time', 'timeEnd', 'count', 'assert']) {
    try { console[name] = quiet; } catch (_) {}
  }

  const touch = matchMedia('(pointer: coarse)').matches;
  let locked = false;

  function lock() {
    if (locked) return;
    locked = true;
    window.dispatchEvent(new Event('cf:locked')); // the page drops its live connection
    const main = document.querySelector('main');
    if (main) main.remove();
    const screen = document.createElement('div');
    screen.className = 'cf-guard';
    screen.innerHTML = '<div><svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true"><path d="M32 4 56 18v28L32 60 8 46V18z" fill="none" stroke="#a78bfa" stroke-width="5" stroke-linejoin="round"/><path d="M42 24a12 12 0 1 0 0 16" fill="none" stroke="#f3f2f7" stroke-width="5" stroke-linecap="round"/></svg><h2>Close developer tools to continue</h2><p>Coreframe paused this page because developer tools are open. Close them and the page reloads by itself.</p></div>';
    document.body.append(screen);
    // Reload once they are closed
    const wait = setInterval(() => {
      if (!sizeSaysOpen() && !debuggerSaysOpen()) {
        clearInterval(wait);
        location.reload();
      }
    }, 1500);
  }

  // Docked developer tools shrink the page inside the window
  function sizeSaysOpen() {
    if (touch) return false;
    return window.outerWidth - window.innerWidth > 170 || window.outerHeight - window.innerHeight > 220;
  }

  // A debugger statement only pauses when developer tools are open, so it takes much longer
  function debuggerSaysOpen() {
    const started = performance.now();
    // eslint-disable-next-line no-debugger
    debugger;
    return performance.now() - started > 120;
  }

  setInterval(() => {
    if (!locked && (sizeSaysOpen() || debuggerSaysOpen())) lock();
  }, 1000);

  // Shortcuts for developer tools and view-source
  window.addEventListener('keydown', (event) => {
    const key = String(event.key || '').toUpperCase();
    const mod = event.ctrlKey || event.metaKey;
    const blocked =
      key === 'F12' ||
      (mod && event.shiftKey && ['I', 'J', 'C', 'K', 'M'].includes(key)) ||
      (mod && event.altKey && ['I', 'J', 'C', 'U'].includes(key)) ||
      (mod && ['U', 'S'].includes(key));
    if (blocked) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  // No right-click menu ("Inspect"), except in text boxes so people can still paste
  document.addEventListener('contextmenu', (event) => {
    if (!event.target.closest('input, textarea')) event.preventDefault();
  });
  document.addEventListener('dragstart', (event) => event.preventDefault());
})();
