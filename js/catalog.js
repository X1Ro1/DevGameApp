import { formatAbilityEffects, getAbilityTag } from '../shared/abilities.js';
import { CATEGORIES, getTier } from '../shared/battleEngine.js';
import { iconSvg } from './icons.js';
import { attachImgFallback, charImgSrc } from './roulette.js';

function avgStat(c) {
  const s = c.stats;
  return Math.round((s.str + s.spd + s.agi + s.abl + s.iq + s.sta + (s.lck ?? 55) + (s.wil ?? 70)) / 8);
}

export function initCatalogModal(animeList, characters) {
  const grid = document.getElementById('catalog-grid');
  const searchEl = document.getElementById('catalog-search');
  const animeSel = document.getElementById('catalog-anime-select');
  const sortSel = document.getElementById('catalog-sort-select');
  const countEl = document.getElementById('catalog-count');

  let initialized = false;
  let searchTimer = null;

  animeSel.innerHTML = `<option value="all">Все аниме (${animeList.length})</option>`;
  for (const a of animeList) {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = a.ruTitle;
    animeSel.appendChild(opt);
  }

  function render() {
    const q = (searchEl.value || '').trim().toLowerCase();
    const aid = animeSel.value;
    const sortBy = sortSel.value;

    let list = characters.filter((c) => {
      if (aid !== 'all' && c.animeId !== aid) return false;
      if (q) {
        const hay = `${c.nameRu} ${c.nameEn} ${c.animeRu} ${c.ability?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === 'overall') return avgStat(b) - avgStat(a);
      return (b.stats[sortBy] ?? 0) - (a.stats[sortBy] ?? 0);
    });

    countEl.textContent = String(list.length);
    grid.innerHTML = '';

    const frag = document.createDocumentFragment();
    for (const c of list) {
      const ov = avgStat(c);
      const tier = getTier(sortBy === 'overall' ? ov : c.stats[sortBy]);
      const card = document.createElement('div');
      card.className = 'cat-card';

      const top = document.createElement('div');
      top.className = 'cat-card-top';
      const img = document.createElement('img');
      img.src = charImgSrc(c);
      img.alt = c.nameRu;
      img.loading = 'lazy';
      img.decoding = 'async';
      attachImgFallback(img, c);

      const grade = document.createElement('div');
      grade.className = 'cat-card-grade';
      grade.style.color = tier.color;
      grade.textContent = `${tier.grade} ${sortBy === 'overall' ? ov : c.stats[sortBy]}`;

      const badge = document.createElement('div');
      badge.className = 'cat-card-anime';
      badge.style.borderLeft = `2px solid ${c.animeAccent || '#d4a353'}`;
      badge.textContent = c.animeShort || c.animeRu;

      top.append(img, grade, badge);

      const body = document.createElement('div');
      body.className = 'cat-card-body';

      const name = document.createElement('div');
      name.className = 'cat-card-name';
      name.textContent = c.nameRu;

      const statsGrid = document.createElement('div');
      statsGrid.className = 'cat-stats-mini';
      for (const cat of CATEGORIES) {
        const pill = document.createElement('div');
        pill.className = 'cat-stat-pill';
        const val = c.stats[cat.key];
        pill.title = cat.label;
        pill.setAttribute('aria-label', `${cat.label}: ${val}`);
        pill.innerHTML = `<span class="stat-ico" style="color:${cat.color}">${iconSvg(cat.icon, 'ico-xs')}</span><span>${val}</span>`;
        statsGrid.appendChild(pill);
      }

      const ab = document.createElement('div');
      ab.className = 'cat-ability-mini';
      ab.innerHTML = `${iconSvg('abl', 'ico-xs')} <span></span>`;
      ab.querySelector('span').textContent = c.ability?.name || '—';

      const abTag = document.createElement('div');
      abTag.className = 'cat-ability-tag';
      abTag.textContent = getAbilityTag(c);
      abTag.title = formatAbilityEffects(c) || c.ability?.desc || '';

      body.append(name, statsGrid, ab, abTag);
      card.append(top, body);
      frag.appendChild(card);
    }
    grid.appendChild(frag);
    initialized = true;
  }

  searchEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(render, 90);
  });
  animeSel.addEventListener('change', render);
  sortSel.addEventListener('change', render);

  return {
    render,
    ensureRendered() {
      if (!initialized) render();
    }
  };
}
