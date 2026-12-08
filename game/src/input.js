// Keyboard and mouse input. Movement is a held direction vector; the action keys
// are edge-triggered and buffered for a few frames so a press during hit-stop
// or a celebration still lands when play resumes.

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_PASS = 4;
export const ACTION_SHOOT_PRESS = 8;
export const ACTION_SHOOT_RELEASE = 16;
export const ACTION_TACKLE = 32;
export const ACTION_MUTE = 64;
export const ACTION_SHAKE = 128;
export const ACTION_DIFF_ROOKIE = 256;
export const ACTION_DIFF_STREET = 512;
export const ACTION_DIFF_PRO = 1024;
export const ACTION_CAM = 2048; // V5.3: V toggles the locked 1.0x overview camera.

/** How long, in seconds, a pressed action stays buffered. */
const BUFFER_SECONDS = 0.18;

const KEY_ACTIONS = {
  Space: ACTION_CONFIRM,
  Enter: ACTION_CONFIRM,
  KeyP: ACTION_PAUSE,
  Escape: ACTION_PAUSE,
  KeyX: ACTION_PASS,
  KeyJ: ACTION_PASS,
  KeyC: ACTION_TACKLE,
  KeyL: ACTION_TACKLE,
  KeyM: ACTION_MUTE,
  KeyR: ACTION_SHAKE,
  KeyV: ACTION_CAM,
  Digit1: ACTION_DIFF_ROOKIE,
  Digit2: ACTION_DIFF_STREET,
  Digit3: ACTION_DIFF_PRO,
};

export function createInput(canvas) {
  const held = new Set();
  let buffered = 0;
  let bufferAge = 0;
  let shootHeld = false;
  let mouse = { x: 0, y: 0, clicked: false };

  function onKeyDown(event) {
    if (event.repeat) return;
    const action = KEY_ACTIONS[event.code];
    if (action !== undefined) {
      buffered |= action;
      bufferAge = 0;
      if (event.code === 'Space') shootHeld = true;
      event.preventDefault();
    }
    held.add(event.code);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
      event.preventDefault();
    }
  }

  function onKeyUp(event) {
    held.delete(event.code);
    if (event.code === 'Space') {
      shootHeld = false;
      buffered |= ACTION_SHOOT_RELEASE;
      bufferAge = 0;
    }
  }

  function onMouseMove(event) {
    const rect = canvas.getBoundingClientRect();
    mouse.x = event.clientX - rect.left;
    mouse.y = event.clientY - rect.top;
  }

  function onMouseDown(event) {
    onMouseMove(event);
    mouse.clicked = true;
    buffered |= ACTION_CONFIRM;
    bufferAge = 0;
  }

  function onBlur() {
    held.clear();
    shootHeld = false;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mousedown', onMouseDown);

  return {
    /** Held movement direction, normalised, from WASD or the arrow keys. */
    direction() {
      let x = 0;
      let y = 0;
      if (held.has('KeyA') || held.has('ArrowLeft')) x -= 1;
      if (held.has('KeyD') || held.has('ArrowRight')) x += 1;
      if (held.has('KeyW') || held.has('ArrowUp')) y -= 1;
      if (held.has('KeyS') || held.has('ArrowDown')) y += 1;
      if (x === 0 && y === 0) return { x: 0, y: 0 };
      const len = Math.hypot(x, y);
      return { x: x / len, y: y / len };
    },
    sprintHeld() {
      return held.has('ShiftLeft') || held.has('ShiftRight');
    },
    shootHeld() {
      return shootHeld;
    },
    mouse() {
      const out = { x: mouse.x, y: mouse.y, clicked: mouse.clicked };
      mouse.clicked = false;
      return out;
    },
    /** Edge-triggered actions pressed since the last call (buffered briefly). */
    takeActions(dt) {
      bufferAge += dt;
      if (bufferAge > BUFFER_SECONDS) buffered = 0;
      const out = buffered;
      buffered = 0;
      return out;
    },
  };
}
