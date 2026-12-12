// Keyboard and mouse. Pointer lock on click for mouse look; held keys by KeyboardEvent.code; one-shot presses
// via pressed(code), cleared every frame.
export function createInput(element) {
  const down = new Set(), once = new Set();
  const mouse = { dx: 0, dy: 0, wheel: 0, locked: false, noLock: false, lastMove: 0 };
  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    down.add(e.code); once.add(e.code);
    if (['Space', 'Tab', 'F1'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => down.delete(e.code));
  addEventListener('blur', () => down.clear());
  // some embedded browsers refuse pointer lock; then the buttons work on the canvas without it (noLock)
  element.addEventListener('click', () => {
    if (mouse.locked || mouse.noLock) return;
    try { element.requestPointerLock?.()?.catch?.(() => { mouse.noLock = true; }); } catch { mouse.noLock = true; }
  });
  document.addEventListener('pointerlockchange', () => { mouse.locked = document.pointerLockElement === element; });
  document.addEventListener('pointerlockerror', () => { mouse.noLock = true; });
  // without pointer lock, dragging with the right button (held to aim) turns the camera instead
  addEventListener('mousemove', (e) => {
    if (!mouse.locked && !(mouse.noLock && down.has('Mouse2'))) return;
    mouse.dx += e.movementX; mouse.dy += e.movementY;
    mouse.lastMove = performance.now();
  });
  // mouse buttons as codes 'Mouse0' (left) and 'Mouse2' (right); only while the pointer is captured, so the
  // click that captures it does not also fire
  addEventListener('mousedown', (e) => {
    if (!mouse.locked && !(mouse.noLock && e.target === element)) return;
    down.add(`Mouse${e.button}`); once.add(`Mouse${e.button}`);
  });
  addEventListener('mouseup', (e) => down.delete(`Mouse${e.button}`));
  addEventListener('contextmenu', (e) => { if (mouse.locked || (mouse.noLock && e.target === element)) e.preventDefault(); });
  addEventListener('wheel', (e) => { mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
  const api = {
    mouse,
    enabled: true,
    held: (code) => api.enabled && down.has(code),
    pressed: (code) => api.enabled && once.has(code),
    axis(neg, pos) { return (api.held(pos) ? 1 : 0) - (api.held(neg) ? 1 : 0); },
    endFrame() { once.clear(); mouse.dx = 0; mouse.dy = 0; mouse.wheel = 0; },
  };
  return api;
}
