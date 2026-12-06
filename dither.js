// Dither: one dot language across the page, borrowed from ordered (Bayer) dithering.
//  1. Project images sit as one-color dot patterns until you hover (or, on touch, until the
//     card is in view), then the real image shows through.
//  2. The portrait arrives as coarse color dots that sharpen into the illustration.
// Everything is drawn once per size and theme; nothing here runs per frame except the
// portrait's short reveal.

(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    // 8x8 Bayer matrix, thresholds in 0..1
    const BAYER = (() => {
        const m = [[0, 2], [3, 1]];
        let b = m;
        for (let n = 2; n < 8; n *= 2) {
            const next = [];
            for (let y = 0; y < n * 2; y++) {
                next.push([]);
                for (let x = 0; x < n * 2; x++) next[y].push(4 * b[y % n][x % n] + m[(y / n) | 0][(x / n) | 0]);
            }
            b = next;
        }
        return b.map(r => r.map(v => (v + 0.5) / 64));
    })();
    const bayer = (x, y) => BAYER[y & 7][x & 7];
    const css = name => getComputedStyle(root).getPropertyValue(name).trim();

    // ---------- shared: sample an image at one value per dot ----------
    // fit: 'cover' crops like object-fit: cover; returns RGBA for a cols x rows grid
    function sample(img, cols, rows, fit) {
        const c = document.createElement('canvas');
        c.width = cols; c.height = rows;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.imageSmoothingQuality = 'high';
        const iw = img.naturalWidth || img.videoWidth, ih = img.naturalHeight || img.videoHeight;
        let sx = 0, sy = 0, sw = iw, sh = ih;
        if (fit === 'cover') {
            const k = Math.max(cols / iw, rows / ih);
            sw = cols / k; sh = rows / k; sx = (iw - sw) / 2; sy = (ih - sh) / 2;
        }
        g.drawImage(img, sx, sy, sw, sh, 0, 0, cols, rows);
        return g.getImageData(0, 0, cols, rows).data;
    }
    const whenLoaded = img => img.complete && img.naturalWidth ? Promise.resolve() :
        new Promise(r => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); });

    // ---------- 2. project images: one-color dots until hover ----------
    const cards = [];
    function drawCard(entry) {
        const { box, img, canvas } = entry;
        const w = box.clientWidth, h = box.clientHeight;
        if (!w || !h || !(img.naturalWidth)) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const B = 3;                                 // css px per dot
        const cols = Math.ceil(w / B), rows = Math.ceil(h / B);
        const data = sample(img, cols, rows, 'cover');
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
        const g = canvas.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = css('--dot-paper') || '#f4f3ef';
        g.fillRect(0, 0, w, h);
        g.fillStyle = css('--dot-ink') || '#1a1a1a';
        // stretch each image's own contrast, and flip dark images (a terminal) so the
        // background reads as paper and the content as dots, like the light ones
        const n = cols * rows, lum = new Float32Array(n);
        for (let i = 0; i < n; i++) lum[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
        const sorted = Float32Array.from(lum).sort();
        const lo = sorted[(n * 0.04) | 0], hi = sorted[(n * 0.96) | 0], mean = sorted[n >> 1];
        const flip = mean < 0.42, span = Math.max(0.08, hi - lo);
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            let v = Math.min(1, Math.max(0, (lum[y * cols + x] - lo) / span));
            if (flip) v = 1 - v;
            const dark = Math.pow(1 - v, 0.85);
            if (dark > bayer(x, y)) g.fillRect(x * B + 0.4, y * B + 0.4, B - 0.8, B - 0.8);
        }
    }
    function setupCards() {
        document.querySelectorAll('.work-card-image').forEach(box => {
            const img = box.querySelector('img') || (() => {
                // Cloi's card is a video: dither its poster frame
                const v = box.querySelector('video');
                if (!v || !v.poster) return null;
                const p = new Image(); p.src = v.poster; return p;
            })();
            if (!img) return;
            const canvas = document.createElement('canvas');
            canvas.className = 'dither-layer';
            canvas.setAttribute('aria-hidden', 'true');
            box.appendChild(canvas);
            const entry = { box, img, canvas };
            cards.push(entry);
            whenLoaded(img).then(() => drawCard(entry));
            const card = box.closest('.work-card');
            const show = on => box.classList.toggle('dither-off', on);
            if (canHover) {
                card.addEventListener('pointerenter', () => show(true));
                card.addEventListener('pointerleave', () => show(false));
            } else {
                new IntersectionObserver(([e]) => show(e.isIntersecting), { threshold: 0.6 }).observe(card);
            }
            card.addEventListener('focusin', () => show(true));
            card.addEventListener('focusout', () => show(false));
        });
    }

    // ---------- 3. portrait: a wave washes the dots away to reveal the illustration ----------
    // Dots at rest. Hover (or, on touch, scrolling it into view) sends a wavy tide line across the
    // portrait: ahead of it the dots sit still, near it they bob and shrink like foam, behind it the
    // real image shows. Moving away pulls the tide back out.
    function setupPortrait() {
        const wrap = document.querySelector('.hero-portrait');
        const img = wrap && wrap.querySelector('img');
        if (!img || reduced) return;
        const canvas = document.createElement('canvas');
        canvas.className = 'dither-layer portrait-dots';
        canvas.setAttribute('aria-hidden', 'true');
        wrap.appendChild(canvas);
        wrap.classList.add('has-dots');
        const g = canvas.getContext('2d');

        const B = 12, L = 4;                         // dot pitch (css px), color levels per channel
        let W = 0, H = 0, dots = [], crop = null;
        const layout = () => {
            W = img.clientWidth; H = img.clientHeight;
            if (!W || !H) return false;
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
            const cols = Math.ceil(W / B), rows = Math.ceil(H / B);
            const data = sample(img, cols, rows, 'cover');
            const ch = (v, t) => Math.round(Math.min(L - 1, Math.max(0, v / 255 * (L - 1) + t))) * 255 / (L - 1);
            dots = [];
            for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
                const q = (y * cols + x) * 4, t = bayer(x, y) - 0.5;
                dots.push({ x: x * B + B / 2, y: y * B + B / 2,
                    c: `rgb(${ch(data[q], t)},${ch(data[q + 1], t)},${ch(data[q + 2], t)})` });
            }
            const iw = img.naturalWidth, ih = img.naturalHeight, k = Math.max(W / iw, H / ih);
            crop = { sw: W / k, sh: H / k, sx: (iw - W / k) / 2, sy: (ih - H / k) / 2 };
            return true;
        };

        // the tide line: x position of the wave front at height y, time t (s), progress p (0..1)
        const BAND = 70;                             // width of the foamy zone behind the front
        const amp = () => Math.max(18, H * 0.06);
        const front = (y, t, p) => {
            const A = amp();
            const wob = 0.6 * Math.sin(y * 0.018 + t * 2.4) + 0.4 * Math.sin(y * 0.041 - t * 3.7);
            return -A - BAND + p * (W + 2 * A + 2 * BAND) + A * wob;
        };

        const render = (p, t) => {
            g.clearRect(0, 0, W, H);
            if (p > 0) {
                // the revealed water side: image clipped to everything left of the tide line
                g.save();
                g.beginPath();
                g.moveTo(-1, -1);
                for (let y = -1; y <= H + 6; y += 6) g.lineTo(front(y, t, p), y);
                g.lineTo(-1, H + 6);
                g.closePath();
                g.clip();
                g.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, W, H);
                g.restore();
            }
            // dots: still ahead of the wave, bobbing and shrinking as it passes
            for (const o of dots) {
                const d = front(o.y, t, p) - o.x;     // > 0 means the wave has reached this dot
                if (d > BAND) continue;
                let r = B * 0.46, dx = 0, dy = 0;
                if (d > -BAND) {
                    const near = 1 - Math.abs(d) / BAND;      // 0 far away .. 1 at the front
                    dy = Math.sin(o.x * 0.09 - t * 6) * 4 * near;
                    dx = Math.cos(o.y * 0.07 + t * 5) * 2 * near;
                    if (d > 0) r *= 1 - d / BAND;
                }
                if (r < 0.4) continue;
                g.fillStyle = o.c;
                g.beginPath();
                g.arc(o.x + dx, o.y + dy, r, 0, Math.PI * 2);
                g.fill();
            }
            if (p > 0 && p < 1) {
                // foam along the crest
                g.beginPath();
                for (let y = -1; y <= H + 6; y += 6) {
                    const x = front(y, t, p) + 3 * Math.sin(y * 0.12 - t * 8);
                    y < 0 ? g.moveTo(x, y) : g.lineTo(x, y);
                }
                g.strokeStyle = 'rgba(255,255,255,0.55)';
                g.lineWidth = 3;
                g.stroke();
            }
            const done = p >= 1;
            img.style.opacity = done ? 1 : 0;
            canvas.style.opacity = done ? 0 : 1;
        };

        const DUR = 1400;                            // ms for a full wash
        const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        let p = 0, target = 0, last = 0, raf = 0, t0 = 0;
        const tick = now => {
            if (!t0) t0 = now;
            const dt = last ? now - last : 16;
            last = now;
            p = target > p ? Math.min(target, p + dt / DUR) : Math.max(target, p - dt / DUR);
            render(ease(p), (now - t0) / 1000);
            raf = p !== target ? requestAnimationFrame(tick) : 0;
            if (!raf) last = 0;
        };
        const go = to => { target = to; if (!raf) raf = requestAnimationFrame(tick); };

        whenLoaded(img).then(() => {
            if (!layout()) return;
            render(0, 0);
            if (canHover) {
                wrap.addEventListener('mouseenter', () => go(1));
                wrap.addEventListener('mouseleave', () => go(0));
            } else {
                new IntersectionObserver(([e], obs) => {
                    if (!e.isIntersecting) return;
                    obs.disconnect();
                    setTimeout(() => go(1), 250);
                }, { threshold: 0.45 }).observe(wrap);
            }
            let rt;
            addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (layout()) render(ease(p), 0); }, 150); });
        });
    }

    // ---------- go ----------
    setupCards();
    setupPortrait();
    let rt;
    const redrawCards = () => cards.forEach(drawCard);
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(redrawCards, 200); });
    new MutationObserver(redrawCards).observe(root, { attributes: true, attributeFilter: ['class'] });
})();
