// material/ミラーボールと海面反射 の描画ロジックを、背景用に軽量化して使用。
(() => {
  const canvas = document.querySelector("#sea");
  const context = canvas.getContext("2d", { alpha: false });
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const palette = ["#0b0f2e", "#16265e", "#22459c", "#2f6fc9", "#4fb3dc", "#a5ecef", "#f4feff"].map(hexToRgb);
  const bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
    .map((row) => row.map((value) => (value + 0.5) / 16));
  const rays = [
    { offset: 0.35, speed: 2, hue: 0.02, thin: false },
    { offset: 1.62, speed: 2, hue: 0.55, thin: true },
    { offset: 2.48, speed: 3, hue: 0.14, thin: false },
    { offset: 4.05, speed: 3, hue: 0.72, thin: true },
    { offset: 5.11, speed: 3, hue: 0.33, thin: false },
    { offset: 3.2, speed: 4, hue: 0.86, thin: true },
    { offset: 0.95, speed: 4, hue: 0.44, thin: false }
  ];
  const bubbles = Array.from({ length: 14 }, (_, index) => ({
    x: random(index),
    y: random(index + 50),
    cycles: 1 + (index % 3),
    size: index % 4 === 0 ? 2 : 1
  }));
  const rayCache = new Map();
  let width = 0;
  let height = 0;
  let animationId;
  let lastDraw = -Infinity;

  function hexToRgb(hex) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  }

  function fract(value) {
    return value - Math.floor(value);
  }

  function random(seed) {
    return fract(Math.sin(seed * 127.1 + 311.7) * 43758.5453);
  }

  function clamp(value) {
    return Math.max(0, Math.min(1, value));
  }

  function hsvToRgb(hue, saturation, value) {
    const h = fract(hue + 1);
    const sector = Math.floor(h * 6);
    const f = h * 6 - sector;
    const p = value * (1 - saturation);
    const q = value * (1 - f * saturation);
    const t = value * (1 - (1 - f) * saturation);
    const colors = [[value, t, p], [q, value, p], [p, value, t], [p, q, value], [t, p, value], [value, p, q]][sector % 6];
    return colors.map((channel) => Math.floor(channel * 255));
  }

  function setPixel(data, x, y, color) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = (y * width + x) * 4;
    data[offset] = color[0];
    data[offset + 1] = color[1];
    data[offset + 2] = color[2];
  }

  function blendPixel(data, x, y, color, alpha) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = (y * width + x) * 4;
    data[offset] += (color[0] - data[offset]) * alpha;
    data[offset + 1] += (color[1] - data[offset + 1]) * alpha;
    data[offset + 2] += (color[2] - data[offset + 2]) * alpha;
  }

  function rayGeometry(ballX, ballY, radius) {
    const key = `${width}x${height}`;
    if (rayCache.has(key)) return rayCache.get(key);
    const length = width * height;
    const cosines = new Float32Array(length);
    const sines = new Float32Array(length);
    const falloff = new Float32Array(length);
    const wobble = new Float32Array(length);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const dx = x - ballX;
        const dy = (y - ballY) * 1.8;
        const distance = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        cosines[index] = Math.cos(angle);
        sines[index] = Math.sin(angle);
        const trueDistance = Math.hypot(x - ballX, y - ballY);
        falloff[index] = trueDistance <= radius + 1.5 ? 0 : Math.max(0, 1.15 - distance / (height * 1.35));
        wobble[index] = distance * 0.35 + angle * 2;
      }
    }

    const geometry = { cosines, sines, falloff, wobble };
    rayCache.set(key, geometry);
    return geometry;
  }

  function drawRainbow(data, phase, progress, ballX, ballY, radius) {
    const geometry = rayGeometry(ballX, ballY, radius);
    const rayStates = rays.map((ray) => {
      const angle = ray.offset + ray.speed * phase;
      return {
        cosine: Math.cos(angle),
        sine: Math.sin(angle),
        color: hsvToRgb(ray.hue + progress, 0.62, 1),
        thin: ray.thin
      };
    });

    for (let index = 0; index < width * height; index++) {
      const falloff = geometry.falloff[index];
      if (!falloff) continue;
      let best = 0;
      let bestRay = rayStates[0];
      for (const ray of rayStates) {
        const alignment = geometry.cosines[index] * ray.cosine + geometry.sines[index] * ray.sine;
        if (alignment > best) {
          best = alignment;
          bestRay = ray;
        }
      }
      const threshold = bestRay.thin ? 0.982 : 0.965;
      if (best <= threshold) continue;
      let strength = (best - threshold) / (1 - threshold);
      strength *= strength;
      strength *= (0.72 + 0.28 * Math.sin(geometry.wobble[index] - phase * 4)) * falloff;
      if (strength < 0.06) continue;
      const x = index % width;
      const y = Math.floor(index / width);
      let alpha = Math.min(0.6, strength * 0.8);
      alpha = Math.round(alpha * 4 + bayer[y & 3][x & 3] - 0.5) / 4;
      if (alpha > 0) blendPixel(data, x, y, bestRay.color, alpha * 0.6);
    }

    for (let index = 0; index < 26; index++) {
      const cycles = 1 + (index % 2);
      const direction = index % 2 ? -1 : 1;
      const x = fract(random(index * 7 + 11) + progress * cycles * direction + 1) * width;
      const y = (0.03 + 0.11 * random(index * 7 + 12)) * height;
      const twinkle = Math.sin(phase * (2 + (index % 3)) + random(index) * Math.PI * 2);
      if (twinkle < 0.3) continue;
      const color = hsvToRgb(random(index * 7 + 13) + progress, 0.6, 1);
      blendPixel(data, x, y, color, 0.85);
      blendPixel(data, x + 1, y, color, 0.5);
      blendPixel(data, x - 1, y, color, 0.5);
      if (twinkle > 0.75) {
        blendPixel(data, x, y + 1, color, 0.5);
        blendPixel(data, x, y - 1, color, 0.5);
      }
    }
  }

  function drawMirrorBall(data, phase, ballX, ballY, radius) {
    const chainColor = [46, 50, 66];
    for (let y = 0; y < ballY - radius; y++) setPixel(data, ballX, y, chainColor);
    setPixel(data, ballX - 1, ballY - radius, chainColor);
    setPixel(data, ballX + 1, ballY - radius, chainColor);
    const tileStep = Math.PI / 16;

    for (let y = Math.floor(ballY - radius); y <= Math.ceil(ballY + radius); y++) {
      for (let x = Math.floor(ballX - radius); x <= Math.ceil(ballX + radius); x++) {
        const dx = (x - ballX) / radius;
        const dy = (y - ballY) / radius;
        const distance = dx * dx + dy * dy;
        if (distance > 1) continue;
        const dz = Math.sqrt(1 - distance);
        const longitude = Math.atan2(dx, dz) + phase;
        const latitude = Math.asin(clamp((dy + 1) / 2) * 2 - 1);
        const tileX = Math.floor(longitude / tileStep);
        const tileY = Math.floor((latitude + Math.PI / 2) / tileStep);
        const noise = random(tileX * 13.7 + tileY * 7.9);
        const accent = random(tileX * 5.3 + tileY * 17.1);
        let light = 0.42 + 0.58 * Math.max(0, -dx * 0.3 - dy * 0.4 + dz * 0.85);
        light = clamp(light * (0.7 + 0.5 * noise));
        let color;
        if (accent < 0.1) color = [210 * light + 30, 48 * light, 40 * light];
        else if (accent < 0.2) color = [50 * light, 140 * light + 20, 230 * light + 25];
        else if (accent < 0.27) color = [235 * light + 20, 175 * light + 10, 60 * light];
        else if (accent < 0.38) color = [255 * clamp(light * 1.35), 255 * clamp(light * 1.35), 252 * clamp(light * 1.35)];
        else color = [176 * light, 186 * light, 205 * light];
        if (Math.sin(phase * 3 + noise * 19) > 0.86) {
          color = color.map((channel, index) => Math.min(255, channel + (index === 2 ? 165 : 170)));
        }
        setPixel(data, x, y, color);
      }
    }

    for (let index = 0; index < 5; index++) {
      const angle = random(index * 31 + 5) * Math.PI * 2 + phase;
      const twinkle = Math.sin(phase * 4 + index * 1.9);
      if (twinkle < 0.55) continue;
      const x = ballX + Math.cos(angle) * (radius - 1);
      const y = ballY + Math.sin(angle) * (radius - 1);
      const arm = twinkle > 0.85 ? 2 : 1;
      const white = [255, 255, 250];
      setPixel(data, x, y, white);
      for (let length = 1; length <= arm; length++) {
        setPixel(data, x + length, y, white);
        setPixel(data, x - length, y, white);
        setPixel(data, x, y + length, white);
        setPixel(data, x, y - length, white);
      }
    }
  }

  function resize() {
    const viewportWidth = Math.max(1, Math.round(window.visualViewport?.width ?? innerWidth));
    const viewportHeight = Math.max(1, Math.round(window.visualViewport?.height ?? innerHeight));
    const ratio = viewportWidth / viewportHeight;
    const pixelSize = Math.min(viewportWidth, viewportHeight) < 640 ? 4 : 5;
    const nextHeight = Math.min(216, Math.max(72, Math.round(viewportHeight / pixelSize)));
    const nextWidth = Math.max(1, Math.round(nextHeight * ratio));

    if (width === nextWidth && height === nextHeight) return false;
    width = nextWidth;
    height = nextHeight;
    canvas.width = width;
    canvas.height = height;
    context.imageSmoothingEnabled = false;
    rayCache.clear();
    lastDraw = -Infinity;
    return true;
  }

  function handleResize() {
    if (!resize()) return;
    if (reducedMotion) draw(0);
  }

  function draw(time) {
    if (!reducedMotion && time - lastDraw < 40) {
      animationId = requestAnimationFrame(draw);
      return;
    }
    lastDraw = time;
    const seconds = reducedMotion ? 0 : time / 1000;
    const progress = fract(seconds / 12);
    const phase = progress * Math.PI * 2;
    const image = context.createImageData(width, height);
    const data = image.data;

    for (let y = 0; y < height; y++) {
      const yn = y / height;
      for (let x = 0; x < width; x++) {
        let light = Math.pow(1 - yn, 1.35);
        const distance = Math.hypot((x - width * 0.5) / (width * 0.72), (y + height * 0.15) / (height * 0.92));
        light += 0.3 * Math.max(0, 1 - distance);
        const waveA = Math.sin(y * 0.85 + 2.5 * Math.sin(x * 0.045 + phase * 2) + phase * 3);
        const waveB = Math.sin(x * 0.09 - phase * 2 + y * 0.5 + 2 * Math.sin(y * 0.12 + phase));
        light += (waveA + waveB) * 0.065 * (0.35 + 0.65 * (1 - yn));
        light += 0.1 * (1 - yn) * Math.sin(x * 0.3 + phase * 4 + 2 * Math.sin(y * 0.7 + phase * 2));

        const level = Math.max(0, Math.min(palette.length - 1, Math.floor(light * 0.98 * (palette.length - 1) + (bayer[y & 3][x & 3] - 0.5) * 1.1)));
        const color = palette[level];
        const offset = (y * width + x) * 4;
        data[offset] = color[0];
        data[offset + 1] = color[1];
        data[offset + 2] = color[2];
        data[offset + 3] = 255;
      }
    }

    const radius = Math.max(7, Math.round(Math.min(width, height) * 0.115));
    const ballX = Math.round(width * 0.5);
    const ballY = Math.round(height * 0.16) + radius;
    drawRainbow(data, phase, progress, ballX, ballY, radius);

    const glint = [255, 255, 255];
    const glintArm = [189, 243, 246];
    for (let index = 0; index < 12; index++) {
      const x = random(index * 3 + 1) * width;
      const y = random(index * 3 + 2) * height * 0.9;
      const twinkle = Math.max(0, Math.sin(phase * (1 + (index % 3)) + random(index * 3 + 3) * Math.PI * 2));
      if (twinkle < 0.55) continue;
      const arm = twinkle > 0.88 ? 3 : twinkle > 0.72 ? 2 : 1;
      setPixel(data, x, y, glint);
      for (let length = 1; length <= arm; length++) {
        const color = length === 1 ? glint : glintArm;
        setPixel(data, x + length, y, color);
        setPixel(data, x - length, y, color);
        setPixel(data, x, y + length, color);
        setPixel(data, x, y - length, color);
      }
    }

    for (const bubble of bubbles) {
      const x = bubble.x * width + 2.5 * Math.sin(phase * (1 + (bubble.size % 2)) + bubble.y * 10);
      const y = fract(bubble.y - progress * bubble.cycles + 1) * height;
      if (bubble.size === 2) {
        setPixel(data, x - 1, y, [205, 242, 246]);
        setPixel(data, x + 1, y, [205, 242, 246]);
        setPixel(data, x, y - 1, [205, 242, 246]);
        setPixel(data, x, y + 1, [205, 242, 246]);
      } else {
        setPixel(data, x, y, [205, 242, 246]);
      }
    }

    drawMirrorBall(data, phase, ballX, ballY, radius);
    context.putImageData(image, 0, 0);

    if (!reducedMotion && !document.hidden) animationId = requestAnimationFrame(draw);
  }

  addEventListener("resize", handleResize, { passive: true });
  window.visualViewport?.addEventListener("resize", handleResize, { passive: true });
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(animationId);
    if (!document.hidden && !reducedMotion) animationId = requestAnimationFrame(draw);
  });
  resize();
  animationId = requestAnimationFrame(draw);
})();
