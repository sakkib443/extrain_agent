import { useEffect, useRef, type RefObject } from 'react';

const COLOURS = [[47, 224, 210], [86, 179, 255], [167, 139, 250], [255, 122, 182], [255, 166, 43]];
const SHADES = 40;
const PALETTE = Array.from({ length: SHADES }, (_, i) => {
  const at = (i / SHADES) * COLOURS.length;
  const a = COLOURS[Math.floor(at)], b = COLOURS[(Math.floor(at) + 1) % COLOURS.length];
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * (at % 1))).join(' ')})`;
});
const TURN = Math.PI * 2;
/** A colour from the loop; any number is fine, whole numbers are full turns. */
const colour = (at: number) => PALETTE[Math.floor((((at % 1) + 1) % 1) * SHADES)];

type Ctx = CanvasRenderingContext2D;
type Dot = { x: number; y: number; z: number };
type Wave = { x: number; y: number; t: number };
const spot = (ctx: Ctx, x: number, y: number, size: number) => { ctx.beginPath(); ctx.arc(x, y, size, 0, TURN); ctx.fill(); };

/** Evenly spread dots on a ball. */
const ball = (count: number): Dot[] => Array.from({ length: count }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  return { x: Math.cos(a) * r, y, z: Math.sin(a) * r };
});

interface Look { cx: number; cy: number; radius: number; time: number; life: number; yaw?: number; pitch?: number; mouse?: { x: number; y: number; on: number }; waves?: Wave[] }
function drawBall(ctx: Ctx, dots: Dot[], o: Look) {
  const yaw = o.time * 0.22 + (o.yaw ?? 0), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(o.pitch ?? 0), sp = Math.sin(o.pitch ?? 0);
  const scale = Math.min(1.2, 0.55 + o.radius / 260), reach = o.radius * 0.5;
  for (const d of dots) {
    const ripple = Math.sin(d.x * 3.1 + o.time * 1.3) + Math.sin(d.y * 4.3 - o.time * 1.7) + Math.sin(d.z * 3.7 + o.time);
    const r = o.radius * (0.8 + 0.1 * o.life + ripple * (0.012 + 0.028 * o.life));
    const x = d.x * cy - d.z * sy, z0 = d.x * sy + d.z * cy, y = d.y * cp - z0 * sp, z = d.y * sp + z0 * cp, near = (z + 1) / 2;
    let px = o.cx + x * r, py = o.cy + y * r, size = (0.5 + near * 1.5) * scale, alpha = (0.1 + near * 0.8) * (0.35 + o.life * 0.65);
    if (o.mouse && o.mouse.on > 0.01) {
      // The surface opens around the pointer.
      const dx = px - o.mouse.x, dy = py - o.mouse.y, far = Math.hypot(dx, dy) || 1;
      if (far < reach) { const f = (1 - far / reach) ** 2 * o.mouse.on; px += (dx / far) * f * reach * 0.42; py += (dy / far) * f * reach * 0.42; size += f * 2.2; alpha = Math.min(1, alpha + f); }
    }
    for (const w of o.waves ?? []) {
      const dx = px - w.x, dy = py - w.y, far = Math.hypot(dx, dy) || 1, off = Math.abs(far - w.t * 650);
      if (off < 70) { const f = (1 - off / 70) * Math.max(0, 1 - w.t / 1.4); px += (dx / far) * f * 22; py += (dy / far) * f * 22; size += f * 1.6; alpha = Math.min(1, alpha + f * 0.6); }
    }
    ctx.globalAlpha = alpha;
    ctx.fillStyle = o.life < 0.15 ? '#7d9499' : colour(Math.atan2(y + z * 0.3, x) / TURN + o.time * 0.03);
    spot(ctx, px, py, size);
  }
}

interface Stage { ctx: Ctx; width: number; height: number; canvas: HTMLCanvasElement }
interface Scene { measure: (s: Stage) => void; draw: (s: Stage) => void; step: (seconds: number, s: Stage) => void; settle?: () => void }
/** Runs a drawing only while it is on screen, and holds it still for people who ask for less motion. */
function useCanvas(ref: RefObject<HTMLCanvasElement | null>, make: () => Scene) {
  const restart = useRef(() => {});
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!, scene = make();
    const stage: Stage = { ctx, width: 0, height: 0, canvas };
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0, last = 0, visible = true;
    const paint = () => { ctx.globalAlpha = 1; ctx.clearRect(0, 0, stage.width, stage.height); scene.draw(stage); };
    const tick = (now: number) => {
      scene.step(Math.min(0.05, (now - last) / 1000), stage);
      last = now;
      paint();
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (still.matches) { scene.settle?.(); paint(); } else if (visible) { last = performance.now(); frame = requestAnimationFrame(tick); }
    };
    const fit = () => {
      const box = canvas.getBoundingClientRect(), scale = Math.min(devicePixelRatio || 1, 2);
      stage.width = box.width; stage.height = box.height;
      canvas.width = box.width * scale; canvas.height = box.height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      scene.measure(stage);
      paint();
    };
    const resize = new ResizeObserver(fit);
    // Text moves when its font arrives, and the drawing follows the text.
    let gone = false;
    void document.fonts.ready.then(() => { if (!gone) fit(); });
    const sight = new IntersectionObserver((entries) => { visible = entries.at(-1)!.isIntersecting; run(); });
    resize.observe(canvas);
    sight.observe(canvas);
    still.addEventListener('change', run);
    restart.current = run;
    return () => { gone = true; cancelAnimationFrame(frame); resize.disconnect(); sight.disconnect(); still.removeEventListener('change', run); };
  }, []);
  return restart;
}

/** The AI as a ball of coloured dots. Awake it ripples; asleep it is small, grey and slow. */
export function Orb({ awake = true }: { awake?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(awake ? 1 : 0);
  const restart = useCanvas(ref, () => {
    let dots: Dot[] = [], life = target.current, time = 0, radius = 0;
    return {
      measure: (s) => { radius = Math.min(s.width, s.height) * 0.4; dots = ball(Math.round(Math.min(1300, Math.max(220, radius * 7)))); },
      step: (seconds) => { life += (target.current - life) * Math.min(1, seconds * 3); time += seconds * (0.25 + life * 0.75); },
      settle: () => { life = target.current; },
      draw: ({ ctx, width, height }) => {
        const cx = width / 2, cy = height / 2, glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 1.24);
        glow.addColorStop(0, `rgb(60 150 220 / ${0.3 * life})`); glow.addColorStop(0.5, `rgb(120 90 220 / ${0.14 * life})`); glow.addColorStop(1, 'rgb(0 0 0 / 0)');
        ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
        drawBall(ctx, dots, { cx, cy, radius, time, life });
      },
    };
  });
  useEffect(() => { target.current = awake ? 1 : 0; restart.current(); }, [awake, restart]);
  return <canvas ref={ref} className="orb" aria-hidden="true" />;
}

const LINK = 135, REACH = 210;
/**
 * The hero's living background: the AI ball on `.orb-seat`, coloured threads all around it, and a pointer it answers to.
 * Moving the pointer turns the ball, parts its surface and feeds it sparks; a click sends a wave through everything.
 */
export function HeroMind() {
  const ref = useRef<HTMLCanvasElement>(null);
  const mouse = useRef({ x: 0, y: 0, on: 0, inside: false, moved: 0 });
  const waves = useRef<Wave[]>([]);
  useEffect(() => {
    const hero = ref.current!.parentElement!;
    const at = (e: PointerEvent) => { const b = hero.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const p = at(e), m = mouse.current;
      m.moved += m.inside ? Math.hypot(p.x - m.x, p.y - m.y) : 0;
      Object.assign(m, p, { inside: true });
    };
    const leave = () => { mouse.current.inside = false; };
    const press = (e: PointerEvent) => { waves.current = [...waves.current.slice(-2), { ...at(e), t: 0 }]; };
    hero.addEventListener('pointermove', move); hero.addEventListener('pointerleave', leave); hero.addEventListener('pointerdown', press);
    return () => { hero.removeEventListener('pointermove', move); hero.removeEventListener('pointerleave', leave); hero.removeEventListener('pointerdown', press); };
  }, []);

  useCanvas(ref, () => {
    let dots: Dot[] = [], cx = 0, cy = 0, radius = 0, time = 0, yaw = 0, pitch = 0;
    let quiet = { left: 0, top: 0, right: 0, bottom: 0 };
    let nodes: { x: number; y: number; vx: number; vy: number }[] = [];
    let sparks: { x: number; y: number; mx: number; my: number; t: number; speed: number; shade: number }[] = [];
    const spark = (x: number, y: number, speed: number) => sparks.push({ x, y, mx: (x + cx) / 2 + (Math.random() - 0.5) * 220, my: (y + cy) / 2 + (Math.random() - 0.5) * 220, t: 0, speed, shade: Math.random() });
    return {
      measure: ({ canvas, width, height }) => {
        const box = canvas.getBoundingClientRect();
        const seat = canvas.parentElement!.querySelector('.orb-seat')!.getBoundingClientRect();
        const text = canvas.parentElement!.querySelector('.pitch')?.getBoundingClientRect() ?? new DOMRect();
        quiet = { left: text.left - box.left - 20, top: text.top - box.top - 10, right: text.right - box.left, bottom: text.bottom - box.top + 10 };
        cx = seat.left - box.left + seat.width / 2; cy = seat.top - box.top + seat.height / 2;
        radius = Math.min(seat.width, seat.height) * 0.5;
        dots = ball(Math.round(Math.min(2300, radius * 6.5)));
        nodes = Array.from({ length: Math.round(Math.min(130, (width * height) / 10500)) }, () => ({ x: Math.random() * width, y: Math.random() * height, vx: (Math.random() - 0.5) * 16, vy: (Math.random() - 0.5) * 16 }));
      },
      step: (seconds, { width, height }) => {
        const m = mouse.current;
        time += seconds;
        m.on += ((m.inside ? 1 : 0) - m.on) * Math.min(1, seconds * 5);
        const ease = Math.min(1, seconds * 3);
        yaw += ((m.inside ? (m.x - cx) / width : 0) * -1.1 - yaw) * ease;
        pitch += ((m.inside ? (m.y - cy) / height : 0) * 1.1 - pitch) * ease;
        for (const n of nodes) {
          n.x += n.vx * seconds; n.y += n.vy * seconds;
          if (n.x < -20) n.x = width + 20; else if (n.x > width + 20) n.x = -20;
          if (n.y < -20) n.y = height + 20; else if (n.y > height + 20) n.y = -20;
        }
        if (m.moved > 55) { m.moved = 0; if (sparks.length < 26) spark(m.x, m.y, 0.9); }
        else if (sparks.length < 5 && Math.random() < seconds * 1.4) { const from = Math.random() * TURN; spark(cx + Math.cos(from) * width * 0.5, cy + Math.sin(from) * height * 0.7, 0.28); }
        sparks = sparks.filter((s) => { s.t += seconds * s.speed; return s.t < 0.9; });
        waves.current = waves.current.filter((w) => (w.t += seconds) < 1.4);
      },
      draw: ({ ctx, width, height }) => {
        const m = mouse.current;
        const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.7);
        glow.addColorStop(0, 'rgb(50 130 220 / .26)'); glow.addColorStop(0.5, 'rgb(130 90 230 / .16)'); glow.addColorStop(1, 'rgb(0 0 0 / 0)');
        ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);

        // Threads. Dim behind the text so it stays easy to read.
        const dim = (x: number, y: number) => (x > quiet.left && x < quiet.right && y > quiet.top && y < quiet.bottom ? 0.22 : 1);
        ctx.lineWidth = 1;
        nodes.forEach((a, i) => {
          if (Math.hypot(a.x - cx, a.y - cy) < radius * 0.85) return;
          const shade = colour(Math.atan2(a.y - cy, a.x - cx) / TURN + time * 0.02), soft = dim(a.x, a.y);
          ctx.fillStyle = ctx.strokeStyle = shade;
          const close = m.on * Math.max(0, 1 - Math.hypot(a.x - m.x, a.y - m.y) / REACH);
          ctx.globalAlpha = Math.min(1, (0.85 + close) * soft); spot(ctx, a.x, a.y, 1.5 + close * 2);
          for (let k = i + 1; k < nodes.length; k++) {
            const b = nodes[k], far = Math.hypot(a.x - b.x, a.y - b.y);
            if (far > LINK) continue;
            ctx.globalAlpha = (1 - far / LINK) * (0.55 + close * 0.45) * soft;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
          if (close > 0) { ctx.globalAlpha = close * 0.7 * Math.max(soft, 0.45); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(m.x, m.y); ctx.stroke(); }
        });

        // Three orbits with a light running on each.
        for (let o = 0; o < 3; o++) {
          const rx = radius * (1.12 + o * 0.1), ry = rx * (0.3 + o * 0.12), turn = -0.5 + o * 0.95 + yaw * 0.4, c = Math.cos(turn), s = Math.sin(turn);
          const on = (a: number) => [cx + Math.cos(a) * rx * c - Math.sin(a) * ry * s, cy + Math.cos(a) * rx * s + Math.sin(a) * ry * c] as const;
          ctx.strokeStyle = ctx.fillStyle = colour(o * 0.36 + 0.02); ctx.globalAlpha = 0.2;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, turn, 0, TURN); ctx.stroke();
          const head = time * (0.55 - o * 0.12) + o * 2;
          for (let k = 0; k < 22; k++) { ctx.globalAlpha = (1 - k / 22) * 0.9; spot(ctx, ...on(head - k * 0.02), 3.2 - k * 0.13); }
        }

        drawBall(ctx, dots, { cx, cy, radius, time, life: 1, yaw, pitch, mouse: m, waves: waves.current });

        for (const s of sparks) {
          ctx.fillStyle = colour(s.shade);
          for (let k = 0; k < 8; k++) {
            const t = s.t - k * 0.014, u = 1 - t;
            if (t <= 0) break;
            const x = u * u * s.x + 2 * u * t * s.mx + t * t * cx, y = u * u * s.y + 2 * u * t * s.my + t * t * cy;
            ctx.globalAlpha = (1 - k / 8) * 0.85 * dim(x, y) * Math.min(1, (0.9 - s.t) * 5); spot(ctx, x, y, 2.7 - k * 0.26);
          }
        }
        for (const w of waves.current) { ctx.strokeStyle = colour(w.t * 0.5); ctx.globalAlpha = 0.35 * (1 - w.t / 1.4); ctx.beginPath(); ctx.arc(w.x, w.y, w.t * 650, 0, TURN); ctx.stroke(); }
      },
    };
  });
  return <canvas ref={ref} className="orb" aria-hidden="true" />;
}

/** A quiet neural network for the sections: drifting points, the lines between them, and signals running along. */
export function Net() {
  const ref = useRef<HTMLCanvasElement>(null);
  useCanvas(ref, () => {
    let nodes: { x: number; y: number; vx: number; vy: number }[] = [];
    let signals: { a: number; b: number; t: number }[] = [];
    return {
      measure: ({ width, height }) => {
        nodes = Array.from({ length: Math.round(Math.min(90, (width * height) / 13000)) }, () => ({ x: Math.random() * width, y: Math.random() * height, vx: (Math.random() - 0.5) * 14, vy: (Math.random() - 0.5) * 14 }));
        signals = [];
      },
      step: (seconds, { width, height }) => {
        for (const n of nodes) {
          n.x += n.vx * seconds; n.y += n.vy * seconds;
          if (n.x < 0 || n.x > width) n.vx *= -1;
          if (n.y < 0 || n.y > height) n.vy *= -1;
        }
        signals = signals.filter((s) => (s.t += seconds * 0.9) < 1);
        if (signals.length < 7 && nodes.length > 1) {
          const a = Math.floor(Math.random() * nodes.length);
          const b = nodes.findIndex((n, i) => i !== a && Math.hypot(n.x - nodes[a].x, n.y - nodes[a].y) < LINK);
          if (b >= 0) signals.push({ a, b, t: 0 });
        }
      },
      draw: ({ ctx, width }) => {
        ctx.lineWidth = 1;
        nodes.forEach((a, i) => {
          ctx.fillStyle = ctx.strokeStyle = colour((a.x / width) * 0.8);
          ctx.globalAlpha = 0.45; spot(ctx, a.x, a.y, 1.6);
          for (let k = i + 1; k < nodes.length; k++) {
            const b = nodes[k], far = Math.hypot(a.x - b.x, a.y - b.y);
            if (far > LINK) continue;
            ctx.globalAlpha = (1 - far / LINK) * 0.24;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
        });
        for (const s of signals) {
          const a = nodes[s.a], b = nodes[s.b];
          ctx.fillStyle = colour((a.x / width) * 0.8);
          ctx.globalAlpha = Math.sin(s.t * Math.PI) * 0.9;
          spot(ctx, a.x + (b.x - a.x) * s.t, a.y + (b.y - a.y) * s.t, 2.4);
        }
      },
    };
  });
  return <canvas ref={ref} className="net" aria-hidden="true" />;
}

export const Typing = () => <span className="typing" role="img" aria-label="AI লিখছে"><i /><i /><i /></span>;
