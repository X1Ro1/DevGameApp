import { sound } from './audio.js';

export function makeFallbackAvatar(name = '?', accent = '#f4d000') {
  const initials = (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="230" height="300" viewBox="0 0 230 300">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="#14161c"/></linearGradient></defs>
    <rect width="230" height="300" fill="url(#g)"/>
    <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="#f2ede4" font-family="Oswald, sans-serif" font-size="72" font-weight="700">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function charImgSrc(char) {
  if (!char) return makeFallbackAvatar('?', '#4b5563');
  const raw = char.image || char.remoteImage || '';
  if (!raw) return makeFallbackAvatar(char.nameRu, char.animeAccent || '#f4d000');
  // Convert leading-slash local paths to relative so GitHub Pages subpaths (/RepoName/) resolve cleanly
  if (raw.startsWith('/images/')) return `.${raw}`;
  return raw;
}

export function attachImgFallback(img, char) {
  img.onerror = () => {
    if (char?.remoteImage && img.src !== char.remoteImage) {
      img.src = char.remoteImage;
      img.onerror = () => {
        img.src = makeFallbackAvatar(char?.nameRu || '?', char?.animeAccent || '#d4a353');
        img.onerror = null;
      };
    } else {
      img.src = makeFallbackAvatar(char?.nameRu || '?', char?.animeAccent || '#d4a353');
      img.onerror = null;
    }
  };
}

export class RouletteSpinner {
  constructor(trackEl, viewportEl) {
    this.trackEl = trackEl;
    this.viewportEl = viewportEl;
    this.rafId = null;
    this.spinToken = 0;
    this.cleanupResize = null;
  }

  stop() {
    this.spinToken += 1;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.cleanupResize) {
      this.cleanupResize();
      this.cleanupResize = null;
    }
  }

  measureGeometry(cardEls, targetIndex) {
    const viewportW = this.viewportEl.clientWidth || 900;
    const targetEl = cardEls[targetIndex];
    const trackRect = this.trackEl.getBoundingClientRect();
    const firstRect = cardEls[0]?.getBoundingClientRect();
    const secondRect = cardEls[1]?.getBoundingClientRect();
    const targetRect = targetEl?.getBoundingClientRect();

    let padLeft = 12;
    let cardWidth = 126;
    let cardStep = 136;
    let targetCenterX = padLeft + targetIndex * cardStep + cardWidth / 2;

    if (targetRect && targetRect.width > 0 && trackRect.width > 0) {
      // offsetWidth ignores winner scale transform; getBoundingClientRect diffs ignore offsetParent quirks on iOS Safari
      targetCenterX = (targetRect.left - trackRect.left) + targetRect.width / 2;
      cardWidth = targetRect.width;
      if (firstRect && firstRect.width > 0) {
        padLeft = firstRect.left - trackRect.left;
        if (secondRect && secondRect.width > 0) {
          cardStep = Math.max(1, secondRect.left - firstRect.left);
        } else {
          cardStep = Math.max(1, firstRect.width + 10);
        }
      }
    } else if (targetEl && targetEl.offsetWidth > 0) {
      targetCenterX = targetEl.offsetLeft + targetEl.offsetWidth / 2;
      cardWidth = targetEl.offsetWidth;
      padLeft = cardEls[0]?.offsetLeft || 12;
      cardStep = cardEls[1] ? Math.max(1, cardEls[1].offsetLeft - cardEls[0].offsetLeft) : cardWidth + 10;
    }

    // Because trackEl already has translate3d(x, 0, 0), shift trackRect relative to viewport only if measuring before reset
    return {
      viewportW,
      padLeft,
      cardWidth,
      cardStep,
      finalOffset: targetCenterX - viewportW / 2
    };
  }

  spin(pool, targetChar, durationMs = 2600) {
    this.stop();
    const token = this.spinToken;
    const totalCards = 38;
    const targetIndex = 31;

    const strip = [];
    for (let i = 0; i < totalCards; i++) {
      if (i === targetIndex) {
        strip.push(targetChar);
      } else {
        strip.push(pool[Math.floor(Math.random() * pool.length)]);
      }
    }

    const frag = document.createDocumentFragment();
    const cardEls = strip.map((ch, idx) => {
      const card = document.createElement('div');
      card.className = 'roulette-item';
      card.style.borderColor = `${ch.animeAccent || '#f4d000'}66`;

      const img = document.createElement('img');
      img.src = charImgSrc(ch);
      img.alt = ch.nameRu;
      img.decoding = 'async';
      // Prioritize initial visible strip and winner neighborhood so mobile spins don't stutter decoding 38 images at once
      const priority = idx <= 8 || (idx >= targetIndex - 3 && idx <= targetIndex + 3);
      img.loading = priority ? 'eager' : 'lazy';
      attachImgFallback(img, ch);

      const overlay = document.createElement('div');
      overlay.className = 'roulette-item-overlay';
      const nm = document.createElement('div');
      nm.className = 'roulette-item-name';
      nm.textContent = ch.nameRu;
      const an = document.createElement('div');
      an.className = 'roulette-item-anime';
      an.textContent = ch.animeShort || ch.animeRu;
      overlay.append(nm, an);
      card.append(img, overlay);
      frag.appendChild(card);
      return card;
    });

    this.trackEl.innerHTML = '';
    this.trackEl.appendChild(frag);
    this.viewportEl.classList.remove('settled');

    this.trackEl.style.transition = '';
    this.trackEl.style.transform = 'translate3d(0px, 0, 0)';

    let geom = this.measureGeometry(cardEls, targetIndex);
    let needsRemeasure = false;
    const onResize = () => { needsRemeasure = true; };
    window.addEventListener('resize', onResize, { passive: true });
    this.cleanupResize = () => window.removeEventListener('resize', onResize);

    const startOffset = 0;
    let lastTickIndex = -1;
    const startTime = performance.now();

    return new Promise((resolve) => {
      const frame = (now) => {
        if (token !== this.spinToken) return;
        if (needsRemeasure) {
          needsRemeasure = false;
          const prevTransform = this.trackEl.style.transform;
          this.trackEl.style.transform = 'translate3d(0px, 0, 0)';
          geom = this.measureGeometry(cardEls, targetIndex);
          this.trackEl.style.transform = prevTransform;
        }
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        // Smooth quartic-ish ease-out with subtle micro-settle baked into the curve itself
        const eased = 1 - Math.pow(1 - t, 3.8);
        const currentOffset = startOffset + (geom.finalOffset - startOffset) * eased;
        this.trackEl.style.transform = `translate3d(${-currentOffset.toFixed(2)}px, 0, 0)`;

        const centerWorld = currentOffset + geom.viewportW / 2 - geom.padLeft;
        const currentIdx = Math.floor(centerWorld / geom.cardStep);
        if (currentIdx !== lastTickIndex && currentIdx >= 0 && currentIdx < totalCards) {
          lastTickIndex = currentIdx;
          sound.tick(1 - t);
        }

        if (t < 1) {
          this.rafId = requestAnimationFrame(frame);
        } else {
          // Final exact alignment check right as spin lands (in case fonts/layout shifted)
          this.trackEl.style.transform = 'translate3d(0px, 0, 0)';
          geom = this.measureGeometry(cardEls, targetIndex);
          this.rafId = null;
          if (this.cleanupResize) {
            this.cleanupResize();
            this.cleanupResize = null;
          }
          this.trackEl.style.transform = `translate3d(${-geom.finalOffset.toFixed(2)}px, 0, 0)`;
          cardEls[targetIndex]?.classList.add('winner-glow');
          sound.land();
          resolve(targetChar);
        }
      };
      this.rafId = requestAnimationFrame(frame);
    });
  }
}
