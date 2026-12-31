// Простая система ввода: клавиши (удержание + нажатие-кадр) и мышь с pointer lock.
const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight',
  'KeyE', 'KeyC', 'KeyR', 'KeyV', 'KeyT', 'Digit1', 'Digit2', 'KeyG', 'KeyJ', 'KeyK', 'KeyF',
]);

export class Input {
  constructor(domElement) {
    this.down = new Set();
    this.pressed = new Set(); // нажато в этом кадре (edge-trigger)
    this.dx = 0;
    this.dy = 0;
    this.locked = false;

    window.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) {
        this.down.add(e.code);
        this.pressed.add(e.code);
      }
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => { this.down.clear(); });

    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === domElement;
    });
  }

  requestLock(domElement) {
    try { return domElement.requestPointerLock(); } catch (e) { return undefined; }
  }

  clearKeys() { this.down.clear(); this.pressed.clear(); }
  // на паузе сбрасываем только удержание: нажатия-кадра нужны для клавиш меню (1/2/R)
  clearHeld() { this.down.clear(); }

  isDown(code) { return this.down.has(code); }

  // истинно один раз на нажатие
  consume(code) {
    if (this.pressed.has(code)) { this.pressed.delete(code); return true; }
    return false;
  }

  takeMouse() {
    const d = { x: this.dx, y: this.dy };
    this.dx = 0; this.dy = 0;
    return d;
  }

  endFrame() { this.pressed.clear(); }
}
