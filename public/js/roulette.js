import { sound } from './audio.js';

export function makeFallbackAvatar(name = '?', accent = '#9b5de5') {
  const initials = (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="230" height="300" viewBox="0 0 230 300">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="#0d1229"/></linearGradient></defs>
    <rect width="230" height="300" fill="url(#g)"/>
    <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-family="sans-serif" font-size="72" font-weight="900">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function charImgSrc(char) {
  if (!char) return makeFallbackAvatar('?', '#475569');
  const raw = char.image || char.remoteImage || '';
  if (!raw) return makeFallbackAvatar(char.nameRu, char.animeAccent || '#9b5de5');
  // Convert leading-slash local paths to relative so GitHub Pages subpaths (/RepoName/) resolve cleanly
  if (raw.startsWith('/images/')) return `.${raw}`;
  return raw;
}

export function attachImgFallback(img, char) {
  img.onerror = () => {
    if (char?.remoteImage && img.src !== char.remoteImage) {
      img.src = char.remoteImage;
      img.onerror = () => {
        img.src = makeFallbackAvatar(char?.nameRu || '?', char?.animeAccent || '#9b5de5');
        img.onerror = null;
      };
    } else {
      img.src = makeFallbackAvatar(char?.nameRu || '?', char?.animeAccent || '#9b5de5');
      img.onerror = null;
    }
  };
}

export class RouletteSpinner {
  constructor(trackEl, viewportEl) {
    this.trackEl = trackEl;
    this.viewportEl = viewportEl;
    this.rafId = null;
    this.cardStep = 136; // 126px card + 10px gap
    this.cardWidth = 126;
    this.padLeft = 12;
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  spin(pool, targetChar, durationMs = 2600) {
    this.stop();
    const totalCards = 42;
    const targetIndex = 34;

    const strip = [];
    for (let i = 0; i < totalCards; i++) {
      if (i === targetIndex) {
        strip.push(targetChar);
      } else {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        strip.push(pick);
      }
    }

    this.trackEl.innerHTML = '';
    const cardEls = strip.map((ch, idx) => {
      const card = document.createElement('div');
      card.className = 'roulette-item';
      card.style.borderColor = `${ch.animeAccent || '#9b5de5'}66`;
      const img = document.createElement('img');
      img.src = charImgSrc(ch);
      img.alt = ch.nameRu;
      img.decoding = 'async';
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
      this.trackEl.appendChild(card);
      return card;
    });

    const viewportW = this.viewportEl.clientWidth || 900;
    const targetCenterX = this.padLeft + targetIndex * this.cardStep + this.cardWidth / 2;
    // Slight natural sub-card jitter so it never looks robotic, still firmly inside winner card
    const jitter = (Math.random() - 0.5) * 32;
    const finalOffset = targetCenterX - viewportW / 2 + jitter;
    const startOffset = 0;

    this.trackEl.style.transform = `translate3d(0px, 0, 0)`;

    let lastTickIndex = -1;
    const startTime = performance.now();

    return new Promise((resolve) => {
      const frame = (now) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        // Quintic ease-out for punchy fast start and suspenseful crawl at end
        const eased = 1 - Math.pow(1 - t, 4.2);
        const currentOffset = startOffset + (finalOffset - startOffset) * eased;
        this.trackEl.style.transform = `translate3d(${-currentOffset}px, 0, 0)`;

        const centerWorld = currentOffset + viewportW / 2 - this.padLeft;
        const currentIdx = Math.floor(centerWorld / this.cardStep);
        if (currentIdx !== lastTickIndex && currentIdx >= 0 && currentIdx < totalCards) {
          lastTickIndex = currentIdx;
          sound.tick(1 - t);
        }

        if (t < 1) {
          this.rafId = requestAnimationFrame(frame);
        } else {
          this.rafId = null;
          // Gently snap dead-center onto winner card
          const exactOffset = targetCenterX - viewportW / 2;
          this.trackEl.style.transition = 'transform 160ms ease-out';
          this.trackEl.style.transform = `translate3d(${-exactOffset}px, 0, 0)`;
          setTimeout(() => {
            this.trackEl.style.transition = '';
          }, 180);
          cardEls[targetIndex]?.classList.add('winner-glow');
          sound.land();
          resolve(targetChar);
        }
      };
      this.rafId = requestAnimationFrame(frame);
    });
  }
}
