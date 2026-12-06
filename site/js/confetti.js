// A short burst of confetti from a point on screen, used by list.js when a shop's part of the list is done.
// The canvas is shown as a popover, so it sits in the top layer above the open list dialog, and it
// removes itself when the pieces have fallen. Skipped when people ask for reduced motion.
window.confetti = (() => {
  "use strict";

  const PIECES = 90;
  const DURATION_MS = 1600;
  const FADE_MS = 400; // the last part of the burst, while pieces fade out
  const GRAVITY = 1400; // px/s²
  const SPEED = { min: 350, max: 750 }; // px/s, upward and outward
  const SIZE = { min: 6, max: 11 }; // px

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const between = (range) => range.min + Math.random() * (range.max - range.min);

  // The site's colours are tokens such as light-dark(#0050aa, #a8c4ff); the browser resolves them.
  function resolveColor(cssValue) {
    const probe = document.createElement("span");
    probe.style.color = cssValue;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }

  function piece(x, y, colors) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9; // mostly upwards
    const speed = between(SPEED);
    return {
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: between(SIZE),
      spin: (Math.random() - 0.5) * 12, // rad/s
      turn: Math.random() * Math.PI,
      color: colors[Math.floor(Math.random() * colors.length)],
      round: Math.random() < 0.3,
    };
  }

  function createCanvas() {
    const canvas = document.createElement("canvas");
    canvas.className = "confetti";
    canvas.setAttribute("aria-hidden", "true");
    const ratio = window.devicePixelRatio || 1;
    canvas.width = innerWidth * ratio;
    canvas.height = innerHeight * ratio;
    document.body.append(canvas);
    if (canvas.showPopover) {
      canvas.popover = "manual";
      canvas.showPopover();
    }
    const context = canvas.getContext("2d");
    context.scale(ratio, ratio);
    return { canvas, context };
  }

  function draw(context, p, alpha) {
    context.save();
    context.globalAlpha = alpha;
    context.fillStyle = p.color;
    context.translate(p.x, p.y);
    context.rotate(p.turn);
    if (p.round) {
      context.beginPath();
      context.arc(0, 0, p.size / 2, 0, Math.PI * 2);
      context.fill();
    } else {
      context.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    }
    context.restore();
  }

  /**
   * Bursts confetti from the middle of a box on screen (an element's getBoundingClientRect(), taken
   * before the page redraws it), in the given CSS colours (tokens such as var(--lidl) are fine).
   */
  function burst(box, cssColors) {
    if (reducedMotion.matches) return;
    const colors = cssColors.map(resolveColor);
    const pieces = Array.from({ length: PIECES }, () => piece(box.left + box.width / 2, box.top + box.height / 2, colors));
    const { canvas, context } = createCanvas();
    const start = performance.now();
    let last = start;

    function frame(now) {
      const elapsed = now - start;
      const dt = (now - last) / 1000;
      last = now;
      if (elapsed >= DURATION_MS) {
        canvas.remove();
        return;
      }
      const alpha = Math.min(1, (DURATION_MS - elapsed) / FADE_MS);
      context.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of pieces) {
        p.vy += GRAVITY * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.turn += p.spin * dt;
        draw(context, p, alpha);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  return { burst };
})();
