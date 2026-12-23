// Draws a contract's code as a round seal. Every dot is a byte (or a few, when the code is long), laid out in rings from
// the rim inwards, and a bigger dot is a bigger value. The bytes that let the code replace itself stand open, like a door.
const TAU = Math.PI * 2;
const DOOR_AT = -0.9; // where on the rim the door hangs: up and to the right
const OPEN = 1.12; // how far it swings out, in radians
const still = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (t) => 1 - (1 - t) ** 3;
const clamp = (t) => Math.min(1, Math.max(0, t));

function layOut(bytes, door, size) {
  const outer = size * 0.405;
  const inner = outer * 0.1;
  const area = Math.PI * (outer ** 2 - inner ** 2);
  const per = Math.max(1, Math.ceil(bytes.length / (area / Math.max(4.6, size / 118) ** 2)));
  const cells = Math.ceil(bytes.length / per);
  const pitch = Math.sqrt(area / cells);
  const ringCount = Math.max(1, Math.round((outer - inner) / pitch));
  const step = (outer - inner) / ringCount;
  const radii = Array.from({ length: ringCount }, (_, k) => outer - step * (k + 0.5));
  const around = radii.reduce((sum, r) => sum + r, 0);

  const values = Array.from({ length: cells }, (_, i) => {
    const part = bytes.subarray(i * per, (i + 1) * per);
    return part.reduce((sum, b) => sum + b, 0) / part.length;
  });
  const low = Math.min(...values);
  const spread = Math.max(...values) - low || 1;

  const rings = [];
  const dots = [];
  let start = 0;
  let spent = 0;
  for (const [k, r] of radii.entries()) {
    spent += r;
    const end = k === ringCount - 1 ? cells : Math.round((cells * spent) / around);
    const count = end - start;
    if (k === 0) rings.turn = DOOR_AT - (TAU * ((door ? (door[0] + door[1]) / 2 : 84) / per)) / count;
    for (let i = 0; i < count; i++) {
      const angle = rings.turn + (TAU * (i + 0.5)) / count;
      const size = pitch * (0.13 + 0.36 * ((values[start + i] - low) / spread) ** 0.75);
      dots.push({ x: Math.cos(angle) * r, y: Math.sin(angle) * r, r: size, angle });
    }
    rings.push({ start, count, r });
    start = end;
  }
  const rim = radii[0];
  const gap = Math.max(pitch, size * 0.024);
  return { bytes, door, per, dots, rings, step, rim, gap };
}

export class Seal {
  constructor(figure) {
    this.figure = figure;
    this.face = document.createElement("div");
    this.face.className = "face";
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.label = document.createElement("p");
    this.label.className = "door";
    this.label.dataset.shut = "";
    this.middle = document.createElement("p");
    this.middle.className = "middle";
    this.face.append(this.canvas, this.label, this.middle);
    figure.prepend(this.face);
    this.draw = this.draw.bind(this);
    this.changed = new Set();
    this.empty = false;
    new ResizeObserver(() => this.fit()).observe(this.face);
    this.canvas.addEventListener("pointermove", (event) => this.point(event));
    this.canvas.addEventListener("pointerleave", () => this.point(null));
  }

  fit() {
    const size = this.face.clientWidth;
    if (!size || size === this.size) return;
    this.size = size;
    const scale = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = this.canvas.height = Math.round(size * scale);
    this.scale = scale;
    if (this.shown) this.plan = layOut(this.shown.bytes, this.shown.door, size);
    this.from = null;
    this.wake();
  }

  /** Shows a contract's code. `door` is [start, end] in the code, or null when there is no way to change it. */
  show({ bytes, door = null, title = "", changed = [], sealed = false, says }) {
    this.fit();
    if (!this.size) return void (this.shown = { bytes, door });
    const before = this.plan;
    this.shown = { bytes, door };
    this.plan = layOut(bytes, door, this.size);
    this.from = before?.dots ?? [];
    this.changed = new Set(changed.map((at) => Math.floor(at / this.plan.per)));
    this.reading = false;
    this.empty = false;
    this.middle.textContent = "";
    this.canvas.setAttribute("aria-label", says);
    this.label.toggleAttribute("data-shut", !door);
    if (door) {
      const bold = document.createElement("span");
      bold.textContent = `${door[1] - door[0]} of ${bytes.length.toLocaleString("en")} bytes`;
      this.label.replaceChildren(title, bold);
    }
    this.stamp(sealed);
    this.began = performance.now();
    this.wake();
  }

  /** There is no code to draw: an empty rim, and why. */
  showNothing(words) {
    this.shown = this.plan = null;
    this.reading = false;
    this.empty = true;
    this.middle.textContent = words;
    this.canvas.setAttribute("aria-label", words);
    this.label.dataset.shut = "";
    this.stamp(false);
    this.wake();
  }

  /** The chain is being read: a sweep goes round until there is something to show. */
  read() {
    this.reading = true;
    this.began = 0;
    this.label.dataset.shut = "";
    this.middle.textContent = "";
    this.stamp(false);
    this.wake();
  }

  stamp(sealed) {
    this.figure.querySelector(".stamp")?.remove();
    if (!sealed) return;
    const mark = document.createElement("div");
    mark.className = "stamp";
    mark.style.animationDelay = still.matches ? "0s" : "0.95s";
    mark.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true"><defs><path id="arc" d="M100 100m-78 0a78 78 0 1 1 156 0a78 78 0 1 1-156 0"/></defs>
      <text font-size="17" textLength="478"><textPath href="#arc">no way to change this code * no way to change this code *</textPath></text>
      <text x="100" y="114" font-size="44" text-anchor="middle" letter-spacing="-2">SEALED</text></svg>`;
    this.face.append(mark);
  }

  point(event) {
    const { plan } = this;
    this.finger = null;
    let words = null;
    if (event && plan && !this.reading) {
      const box = this.canvas.getBoundingClientRect();
      const x = event.clientX - box.left - this.size / 2;
      const y = event.clientY - box.top - this.size / 2;
      this.finger = { x, y };
      const ring = plan.rings[Math.floor((plan.rings[0].r + plan.step / 2 - Math.hypot(x, y)) / plan.step)];
      if (ring) {
        const turn = (((Math.atan2(y, x) - plan.rings.turn) % TAU) + TAU) % TAU;
        const at = (ring.start + Math.min(ring.count - 1, Math.floor((turn / TAU) * ring.count))) * plan.per;
        const part = [...plan.bytes.subarray(at, Math.min(at + plan.per, at + 4))].map((b) => b.toString(16).padStart(2, "0"));
        words = `Byte ${(at + 1).toLocaleString("en")}: ${part.join(" ")}${plan.per > 4 ? " …" : ""}`;
      }
    }
    this.onpoint?.(words);
    this.wake();
  }

  wake() {
    this.frame ||= requestAnimationFrame(this.draw);
  }

  draw(now) {
    this.frame = 0;
    const { plan, size } = this;
    if (!size) return;
    const pen = this.canvas.getContext("2d");
    pen.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    pen.clearRect(0, 0, size, size);
    pen.translate(size / 2, size / 2);

    if (!plan) {
      pen.strokeStyle = "#a9c0ff";
      pen.lineWidth = 1.5;
      const sweep = this.reading ? now / 260 : null;
      for (let i = 0; i < 48; i++) {
        const angle = (TAU * i) / 48;
        const near = sweep === null ? 0 : 1 - (((sweep - angle) % TAU) + TAU) % TAU / TAU;
        pen.beginPath();
        pen.arc(Math.cos(angle) * size * 0.4, Math.sin(angle) * size * 0.4, size * (0.009 + 0.009 * near ** 3), 0, TAU);
        pen.stroke();
      }
      if (this.reading && !still.matches) this.wake();
      return;
    }

    const age = still.matches ? 9999 : now - (this.began ?? 0);
    const sweep = now / 420;
    pen.fillStyle = "#d3deff";
    pen.beginPath();
    const marked = [];
    const doorCells = plan.door && !this.reading ? [Math.floor(plan.door[0] / plan.per), Math.floor((plan.door[1] - 1) / plan.per)] : null;
    for (const [i, dot] of plan.dots.entries()) {
      if (doorCells && i >= doorCells[0] && i <= doorCells[1]) continue;
      let { x, y, r } = dot;
      if (this.reading) {
        const behind = ((((sweep - dot.angle) % TAU) + TAU) % TAU) / TAU;
        r *= still.matches ? 0.6 : 0.3 + 0.95 * (1 - behind) ** 3;
      } else if (age < 1100) {
        const t = ease(clamp((age - (i / plan.dots.length) * 560) / 440));
        const old = this.from?.[i];
        x = old ? old.x + (x - old.x) * t : x * (1.12 - 0.12 * t);
        y = old ? old.y + (y - old.y) * t : y * (1.12 - 0.12 * t);
        r = old ? old.r + (r - old.r) * t : r * t;
      }
      if (this.finger) {
        const near = clamp(1 - Math.hypot(x - this.finger.x, y - this.finger.y) / (size * 0.11));
        r *= 1 + 0.75 * near;
      }
      if (this.changed.has(i)) {
        marked.push([x, y]);
        continue;
      }
      pen.moveTo(x + r, y);
      pen.arc(x, y, r, 0, TAU);
    }
    pen.fill();

    // Bytes that differ from the version before.
    if (marked.length > 0) {
      const t = ease(clamp((age - 800) / 500));
      pen.fillStyle = pen.strokeStyle = "#fff";
      pen.lineWidth = 2;
      for (const [x, y] of marked) {
        pen.beginPath();
        pen.arc(x, y, plan.gap * 0.42, 0, TAU);
        pen.fill();
        pen.beginPath();
        pen.arc(x, y, plan.gap * (3 - 1.9 * t), 0, TAU);
        pen.globalAlpha = t;
        pen.stroke();
        pen.globalAlpha = 1;
      }
    }

    // The door: always drawn one dot to a byte, however long the code is.
    if (plan.door && !this.reading) {
      const count = plan.door[1] - plan.door[0];
      const swing = OPEN * ease(clamp((age - 620) / 620));
      const half = (count * plan.gap) / 2;
      const along = DOOR_AT + Math.PI / 2;
      const hingeX = Math.cos(DOOR_AT) * plan.rim - Math.cos(along) * half;
      const hingeY = Math.sin(DOOR_AT) * plan.rim - Math.sin(along) * half;
      pen.fillStyle = "#c8ff00";
      pen.beginPath();
      for (let i = 0; i < count; i++) {
        const far = plan.gap * (i + 0.5);
        const x = hingeX + Math.cos(along - swing) * far;
        const y = hingeY + Math.sin(along - swing) * far;
        const r = plan.gap * 0.44 * ease(clamp((age - 380 - i * 40) / 260));
        pen.moveTo(x + r, y);
        pen.arc(x, y, r, 0, TAU);
      }
      pen.fill();
    }
    if (!still.matches && (this.reading || age < 1500)) this.wake();
  }
}
