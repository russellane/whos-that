// Who's that? -- reads the text of a paused Netflix / HBO Max screenshot (sent by an
// iPhone Shortcut as #ocr=<text>), works out the show and episode, and shows that
// episode's cast from TMDB, guest stars first.
'use strict';
{
  const KEY_STORE = 'actorid.tmdbKey';
  const LAST_STORE = 'actorid.last';
  const main = document.getElementById('main');
  const sheet = document.getElementById('sheet');
  const sheetBody = document.getElementById('sheet-body');
  const state = { parsed: null, renderId: 0, photos: new Map() };
  let sheetToken = 0;

  // ---------- small helpers ----------

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private browsing */ } },
  };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : String(kid));
    }
    return el;
  }

  const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();

  function similar(a, b) {
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    if (x.includes(y) || y.includes(x)) return 0.8;
    const A = new Set(x.split(' '));
    const B = new Set(y.split(' '));
    let both = 0;
    for (const w of A) if (B.has(w)) both += 1;
    return both / (A.size + B.size - both);
  }

  const photo = (path, size) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : '');
  const yearOf = (d) => (d || '').slice(0, 4);
  const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  function getLast() {
    try { return JSON.parse(store.get(LAST_STORE) || 'null'); } catch { return null; }
  }

  // ---------- TMDB ----------

  class TmdbError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }

  const cache = new Map();

  function tmdbWith(key, path, params = {}) {
    const url = new URL(`https://api.themoviedb.org/3${path}`);
    url.searchParams.set('language', 'en-US');
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, v);
    const headers = { accept: 'application/json' };
    // The long "API Read Access Token" is a JWT and goes in a header; the short "API Key" goes in the URL.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url.searchParams.set('api_key', key);
    const id = `${url}|${key.slice(-8)}`;
    if (!cache.has(id)) {
      const p = fetch(url, { headers }).then(async (res) => {
        if (!res.ok) {
          let msg = `TMDB error ${res.status}`;
          try { const j = await res.json(); if (j.status_message) msg = j.status_message; } catch { /* not JSON */ }
          throw new TmdbError(msg, res.status);
        }
        return res.json();
      });
      cache.set(id, p);
      p.catch(() => cache.delete(id));
    }
    return cache.get(id);
  }

  function tmdb(path, params) {
    const key = (store.get(KEY_STORE) || '').trim();
    if (!key) return Promise.reject(new TmdbError('No TMDB key saved.', 401));
    return tmdbWith(key, path, params);
  }

  // ---------- reading the screenshot text ----------

  // "S1:E3", "S1 E3", "S01E03", "Season 1: Ep. 3", "Season 1 Episode 3"
  const SE_RE = /\bS(?:eason)?\s*(\d{1,2})\s*[:,.·•\-–]?\s*E(?:p(?:isode)?\.?)?\s*(\d{1,3})\b/i;
  // Limited series show only "E3" or "Episode 3".
  const EP_RE = /(?:^|[\s:"“(])(?:E|Ep\.|Episode)\s*(\d{1,3})\b/;
  // Player buttons and labels that are never the title.
  const JUNK_RE = new RegExp(`^(?:${[
    'episodes?', 'next ep(?:isode)?\\.?', 'speed(?: ?\\(?[\\d.]+x\\)?)?', 'normal', '[\\d.]+x',
    'lock(?:ed)?(?: screen)?', 'unlock', 'audio(?: (?:&|and) subtitles)?', 'subtitles', 'cc',
    'skip(?: intro| recap| credits| ad)?', 'watch credits', 'start over', 'more episodes', 'more like this',
    'cast', 'settings', 'back', 'close', 'done', 'netflix', 'hbo', 'max', 'hbo ?max', 'now playing',
    'airplay', 'chromecast', 'hd', '4k', 'uhd', 'hdr', 'dolby(?: vision| atmos)?', 'live', 'up next',
    'resume', 'play', 'pause', 'restart', 'details', 'info', 'for you', 'who[’\']?s that\\??',
  ].join('|')})$`, 'i');
  const TIME_RE = /^-?\d{1,2}(?::\d{2}){1,2}(?:\s*(?:left|remaining))?$|^(?:\d+\s*h(?:r|rs)?\s*)?\d+\s*m(?:in)?\s*(?:left|remaining)$/i;

  const cleanLine = (l) => l.replace(/\s+/g, ' ').replace(/^[<>×✕|•·\s]+|[<>×✕|•·\s]+$/g, '').trim();
  const trimEdge = (s) => (s || '').replace(/^[\s:–—\-•|·,"“”']+|[\s:–—\-•|·,"“”']+$/g, '').trim();
  const usable = (l) => !!l && l.length > 1 && /[a-z]{2}/i.test(l) && !JUNK_RE.test(l) && !TIME_RE.test(l) && !/^[[(♪♫-]/.test(l);

  function parseScreen(text) {
    const lines = (text || '').split(/\r?\n+/).map(cleanLine).filter(Boolean);
    const out = { lines, titles: [], season: null, episode: null, episodeTitle: '' };
    let at = -1;
    let m = null;
    for (let i = 0; i < lines.length && at < 0; i += 1) {
      m = SE_RE.exec(lines[i]);
      if (m) { at = i; out.season = Number(m[1]); out.episode = Number(m[2]); }
    }
    for (let i = 0; i < Math.min(lines.length, 6) && at < 0; i += 1) {
      m = EP_RE.exec(lines[i]);
      if (m && !JUNK_RE.test(lines[i])) { at = i; out.season = 1; out.episode = Number(m[1]); }
    }
    if (at >= 0) {
      const line = lines[at];
      const before = trimEdge(line.slice(0, m.index));
      const after = trimEdge(line.slice(m.index + m[0].length));
      if (/[a-z]/i.test(after)) out.episodeTitle = after;
      if (usable(before)) out.titles.push(before);
      for (const j of [at - 1, at - 2]) if (usable(lines[j])) out.titles.push(trimEdge(lines[j]));
      if (!out.titles.length && usable(lines[at + 1])) out.titles.push(trimEdge(lines[at + 1]));
      if (!out.episodeTitle && out.titles.length && usable(lines[at + 1])) out.episodeTitle = trimEdge(lines[at + 1]);
    } else {
      for (const l of lines) {
        if (usable(l)) out.titles.push(trimEdge(l));
        if (out.titles.length >= 5) break;
      }
    }
    out.titles = [...new Set(out.titles.filter(Boolean))];
    return out;
  }

  // ---------- matching to TMDB ----------

  function scoreResult(r, query, rank, isTv) {
    const sim = Math.max(similar(r.name || r.title, query), similar(r.original_name || r.original_title, query));
    let s = sim === 1 ? 100 : sim >= 0.8 ? 55 : sim * 45;
    if (!isTv && r.media_type === 'movie') s += 5; // no season/episode on screen usually means a movie
    s += Math.min(20, Math.log10(1 + (r.vote_count || 0)) * 5);
    s -= rank * 8; // lines lower on the screen are less likely to be the title
    return s;
  }

  async function identify(parsed) {
    const isTv = parsed.season != null;
    const queries = parsed.titles.slice(0, 4);
    const pages = await Promise.all(queries.map((q) => tmdb(isTv ? '/search/tv' : '/search/multi', { query: q, include_adult: 'false' })));
    let best = null;
    pages.forEach((page, rank) => {
      for (const raw of (page.results || []).slice(0, 10)) {
        const r = isTv ? { ...raw, media_type: 'tv' } : raw;
        if (r.media_type !== 'tv' && r.media_type !== 'movie') continue;
        const score = scoreResult(r, queries[rank], rank, isTv);
        if (!best || score > best.score) {
          best = { score, type: r.media_type, id: r.id, name: r.name || r.title, year: yearOf(r.first_air_date || r.release_date) };
        }
      }
    });
    return best && best.score >= 55 ? best : null;
  }

  async function getEpisode(id, season, episode) {
    try {
      return await tmdb(`/tv/${id}/season/${season}/episode/${episode}`, { append_to_response: 'credits' });
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  // Netflix and TMDB sometimes number episodes differently; the episode's name settles it.
  async function findEpisodeByName(id, season, name) {
    try {
      const s = await tmdb(`/tv/${id}/season/${season}`);
      let best = null;
      for (const ep of s.episodes || []) {
        const sc = similar(ep.name, name);
        if (sc >= 0.6 && (!best || sc > best.sc)) best = { ...ep, sc };
      }
      return best;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async function loadCast(pick, season, episode, epHint) {
    if (pick.type === 'movie') {
      const m = await tmdb(`/movie/${pick.id}`, { append_to_response: 'credits' });
      return {
        pick, heading: m.title, poster: m.poster_path, note: '', season: null, episode: null,
        sub: [yearOf(m.release_date), 'Movie'].filter(Boolean).join(' · '),
        guests: [], main: (m.credits?.cast || []).slice(0, 48),
        year: Number(yearOf(m.release_date)) || null, ids: {},
      };
    }
    const show = await tmdb(`/tv/${pick.id}`, { append_to_response: 'aggregate_credits,external_ids' });
    const series = (show.aggregate_credits?.cast || []).map((p) => ({
      id: p.id, name: p.name, profile_path: p.profile_path, episodes: p.total_episode_count || 0,
      character: (p.roles || []).map((r) => r.character).filter(Boolean).slice(0, 2).join(' / '),
    })).sort((a, b) => b.episodes - a.episodes).slice(0, 36);
    const out = {
      pick, heading: show.name, poster: show.poster_path, note: '', season: null, episode: null,
      sub: `${yearOf(show.first_air_date)} · whole series`.replace(/^ · /, ''), guests: [], main: series,
      year: Number(yearOf(show.first_air_date)) || null, ids: show.external_ids || {},
    };
    if (season && episode) {
      let ep = await getEpisode(pick.id, season, episode);
      if (epHint && (!ep || similar(ep.name, epHint) < 0.6)) {
        const alt = await findEpisodeByName(pick.id, season, epHint);
        if (alt) ep = await getEpisode(pick.id, alt.season_number, alt.episode_number);
      }
      if (ep) {
        out.season = ep.season_number;
        out.episode = ep.episode_number;
        out.year = Number(yearOf(ep.air_date)) || out.year;
        out.sub = `Season ${ep.season_number}, episode ${ep.episode_number}${ep.name ? ` · ${ep.name}` : ''}`;
        if (ep.credits?.cast?.length) out.main = ep.credits.cast;
        const mainIds = new Set(out.main.map((p) => p.id));
        out.guests = (ep.credits?.guest_stars || []).filter((p) => !mainIds.has(p.id));
      } else {
        out.note = `TMDB doesn't list season ${season}, episode ${episode}, so this is the cast of the whole series.`;
      }
    }
    return out;
  }

  // ---------- photos from the show, or from when it was filmed ----------

  async function getJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
    return res.json();
  }

  const memo = new Map();
  function once(key, make) {
    if (!memo.has(key)) {
      const p = make();
      memo.set(key, p);
      p.catch(() => memo.delete(key));
    }
    return memo.get(key);
  }

  async function eachLimited(items, limit, fn) {
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await fn(item);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  }

  // TVmaze has character photos (the actor in the role) for many shows.
  async function inCharacterPhotos(r) {
    const ids = r.ids || {};
    const lookups = [
      ids.imdb_id && `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(ids.imdb_id)}`,
      ids.tvdb_id && `https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(ids.tvdb_id)}`,
      `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(r.heading)}`,
    ].filter(Boolean);
    let show = null;
    for (const url of lookups) {
      try { show = await getJson(url); break; } catch { /* try the next way */ }
    }
    if (!show?.id) return new Map();
    const lists = [getJson(`https://api.tvmaze.com/shows/${show.id}/cast`).catch(() => [])];
    if (r.season && r.episode) {
      lists.push(getJson(`https://api.tvmaze.com/shows/${show.id}/episodebynumber?season=${r.season}&number=${r.episode}`)
        .then((ep) => getJson(`https://api.tvmaze.com/episodes/${ep.id}/guestcast`))
        .catch(() => []));
    }
    const found = new Map();
    for (const list of await Promise.all(lists)) {
      for (const c of list) {
        const src = c.character?.image?.medium || c.character?.image?.original;
        if (src && !c.self) {
          found.set(norm(c.person?.name), { src, label: 'In the show', credit: { text: 'TVmaze', href: c.character.url || show.url } });
        }
      }
    }
    return found;
  }

  const yearIn = (s) => { const m = /\b(19[5-9]\d|20[0-4]\d)\b/.exec(s || ''); return m ? Number(m[1]) : null; };

  async function commonsCategory(title) {
    const u = new URL('https://commons.wikimedia.org/w/api.php');
    const q = {
      action: 'query', format: 'json', origin: '*', generator: 'categorymembers', gcmtitle: title,
      gcmtype: 'file|subcat', gcmlimit: '200', prop: 'imageinfo', iiprop: 'url|size|extmetadata',
      iiurlwidth: '360', iiextmetadatafilter: 'DateTimeOriginal',
    };
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    const d = await getJson(u);
    const files = [];
    const subcats = [];
    for (const pg of Object.values(d.query?.pages || {})) {
      if (pg.ns === 14) { subcats.push(pg.title); continue; }
      const ii = pg.imageinfo?.[0];
      if (!ii?.thumburl || !/\.(jpe?g|png|webp)$/i.test(pg.title)) continue;
      files.push({
        src: ii.thumburl, page: ii.descriptionurl, portrait: ii.height >= ii.width * 0.9, title: pg.title,
        year: yearIn(ii.extmetadata?.DateTimeOriginal?.value) ?? yearIn(pg.title),
      });
    }
    return { files, subcats };
  }

  // Nearest in time, preferring upright photos named after the actor (portraits, not crowd shots).
  function closest(items, target, surname = '') {
    let best = null;
    for (const it of items) {
      if (it.year == null) continue;
      const named = surname && norm(it.title).includes(surname);
      const d = Math.abs(it.year - target) - (it.portrait ? 0.5 : 0) - (named ? 0.5 : 0);
      if (!best || d < best.d) best = { ...it, d };
    }
    return best;
  }

  // A dated photo of the actor on Wikimedia Commons, taken close to when the show or movie was made.
  async function periodPhoto(personId, name, target) {
    const ext = await tmdb(`/person/${personId}/external_ids`);
    if (!ext.wikidata_id) return null;
    const wd = await getJson(`https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&origin=*&property=P373&entity=${encodeURIComponent(ext.wikidata_id)}`);
    const cat = wd.claims?.P373?.[0]?.mainsnak?.datavalue?.value;
    if (!cat) return null;
    const surname = norm(name).split(' ').pop();
    const top = await commonsCategory(`Category:${cat}`);
    let best = closest(top.files, target, surname);
    if (!best || best.d > 1) {
      // Busy categories keep their photos in subcategories such as "Winona Ryder in 2016",
      // sometimes one level down under "... by year".
      let yearCats = top.subcats;
      if (!yearCats.some((t) => yearIn(t))) {
        const byYear = top.subcats.find((t) => /\bby year\b/i.test(t));
        if (byYear) yearCats = (await commonsCategory(byYear)).subcats;
      }
      const sub = closest(yearCats.map((title) => ({ title, year: yearIn(title) })), target);
      if (sub && sub.d < (best?.d ?? Infinity)) {
        const inner = await commonsCategory(sub.title);
        const pick = closest(inner.files.map((f) => ({ ...f, year: f.year ?? sub.year })), target, surname);
        if (pick && pick.d < (best?.d ?? Infinity)) best = pick;
      }
    }
    if (!best || Math.abs(best.year - target) > 2) return null;
    return { src: best.src, label: `${best.year} photo`, credit: { text: 'Wikimedia Commons', href: best.page } };
  }

  function setPhoto(p, best, token) {
    const im = new Image();
    im.onload = () => {
      if (token !== state.renderId) return;
      state.photos.set(p.id, best);
      for (const ph of document.querySelectorAll(`.card[data-pid="${p.id}"] .ph`)) ph.replaceChildren(...cardPhoto(p));
    };
    im.src = best.src;
  }

  // Swap each headshot for a photo from the show, or else one from around when it was filmed.
  async function betterPhotos(r, token) {
    const people = [...r.guests, ...r.main];
    const inShow = r.pick.type === 'tv' ? await inCharacterPhotos(r).catch(() => new Map()) : new Map();
    if (token !== state.renderId) return;
    const rest = [];
    for (const p of people) {
      const hit = inShow.get(norm(p.name));
      if (hit) setPhoto(p, hit, token);
      else rest.push(p);
    }
    if (!r.year) return;
    const target = r.year - 0.5; // filming usually runs into the year before release
    await eachLimited(rest.slice(0, 30), 4, async (p) => {
      if (token !== state.renderId) return;
      const found = await once(`period:${p.id}:${target}`, () => periodPhoto(p.id, p.name, target)).catch(() => null);
      if (found && token === state.renderId) setPhoto(p, found, token);
    });
  }

  // ---------- screens ----------

  const spinner = (msg) => h('div', { class: 'center' }, h('div', { class: 'spinner' }), msg ? h('p', { text: msg }) : null);

  function renderLoading(msg) { main.replaceChildren(spinner(msg)); }

  function renderSetup(error) {
    const input = h('input', {
      type: 'password', id: 'key', placeholder: 'Paste your TMDB key here',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    });
    const status = h('p', { class: error ? 'err' : 'muted', text: error || '' });
    const save = async (e) => {
      e.preventDefault();
      const key = input.value.trim();
      if (!key) return;
      status.className = 'muted';
      status.textContent = 'Checking the key…';
      try {
        await tmdbWith(key, '/configuration');
        store.set(KEY_STORE, key);
        start();
      } catch (err) {
        status.className = 'err';
        status.textContent = err.status === 401 ? 'TMDB didn’t accept that key. Copy it again and paste it here.' : `Couldn’t reach TMDB: ${err.message}`;
      }
    };
    main.replaceChildren(h('section', { class: 'setup' },
      h('h2', { text: 'One-time setup' }),
      h('p', { text: 'This gets cast lists and actor photos from TMDB, a free movie and TV database. It needs a free TMDB key, which stays on this phone.' }),
      h('ol', {},
        h('li', {}, 'Make a free account at ', h('a', { href: 'https://www.themoviedb.org/signup' }, 'themoviedb.org'), '.'),
        h('li', {}, 'Open ', h('a', { href: 'https://www.themoviedb.org/settings/api' }, 'Settings → API'), ' and request a key. Choose Developer and say it’s for personal use.'),
        h('li', { text: 'Copy the “API Read Access Token” (the long one) and paste it below.' })),
      h('form', { class: 'row', onsubmit: save }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Save')),
      status));
  }

  function renderError(err, retry) {
    if (err.status === 401) { renderSetup('TMDB rejected the saved key. Paste it again.'); return; }
    main.replaceChildren(h('div', { class: 'center' },
      h('p', { class: 'err', text: `Something went wrong: ${err.message}` }),
      h('button', { class: 'btn', type: 'button', onclick: retry || start }, 'Try again')));
  }

  function lastButton() {
    const last = getLast();
    if (!last) return null;
    const label = last.type === 'tv' && last.season ? `${last.name}, season ${last.season} episode ${last.episode}` : last.name;
    return h('div', { class: 'last' },
      h('p', { class: 'muted', text: 'Last lookup' }),
      h('button', { class: 'btn', type: 'button', onclick: () => showCast(last, last.season, last.episode, '', 'last') }, label));
  }

  function renderSearch(query = '', message = '') {
    const input = h('input', { type: 'search', id: 'q', placeholder: 'Show or movie', autocomplete: 'off', enterkeyhint: 'search' });
    input.value = query;
    const results = h('div', { class: 'results' });
    const run = async (e) => {
      e?.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      results.replaceChildren(spinner());
      try {
        const page = await tmdb('/search/multi', { query: q, include_adult: 'false' });
        const items = (page.results || []).filter((r) => r.media_type === 'tv' || r.media_type === 'movie').slice(0, 12);
        results.replaceChildren(...(items.length ? items.map(resultRow) : [h('p', { class: 'muted', text: 'No matches. Try fewer words.' })]));
      } catch (err) {
        if (err.status === 401) { renderSetup('TMDB rejected the saved key. Paste it again.'); return; }
        results.replaceChildren(h('p', { class: 'err', text: err.message }));
      }
    };
    main.replaceChildren(h('section', { class: 'search' },
      h('h2', { text: 'What are you watching?' }),
      message ? h('p', { class: 'muted', text: message }) : null,
      h('form', { class: 'row', onsubmit: run }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Search')),
      results,
      lastButton(),
      state.parsed?.lines.length ? screenText(state.parsed) : null));
    if (query) run();
  }

  function resultRow(r) {
    const name = r.name || r.title;
    const pick = { type: r.media_type, id: r.id, name, year: yearOf(r.first_air_date || r.release_date) };
    const p = state.parsed;
    return h('button', {
      class: 'result', type: 'button',
      onclick: () => showCast(pick, p?.season, p?.episode, p?.episodeTitle, 'manual'),
    },
    r.poster_path ? h('img', { src: photo(r.poster_path, 'w92'), alt: '' }) : h('span', { class: 'noimg' }),
    h('span', {}, name, h('small', { text: [r.media_type === 'tv' ? 'TV series' : 'Movie', pick.year].filter(Boolean).join(' · ') })));
  }

  function episodePicker(r) {
    const s = h('input', { type: 'number', id: 'season', min: '1', inputmode: 'numeric', 'aria-label': 'Season' });
    const e = h('input', { type: 'number', id: 'episode', min: '1', inputmode: 'numeric', 'aria-label': 'Episode' });
    s.value = r.season ?? '';
    e.value = r.episode ?? '';
    const go = (ev) => {
      ev.preventDefault();
      const ns = parseInt(s.value, 10) || null;
      const ne = parseInt(e.value, 10) || null;
      showCast(r.pick, ns, ne, '', 'manual');
    };
    return h('form', { class: 'ep', onsubmit: go },
      h('label', {}, 'Season', s), h('label', {}, 'Episode', e),
      h('button', { class: 'btn', type: 'submit' }, 'Go'));
  }

  function cardPhoto(p) {
    const best = state.photos.get(p.id);
    if (best) return [h('img', { src: best.src, alt: '' }), h('span', { class: 'tag', text: best.label })];
    return [p.profile_path
      ? h('img', { src: photo(p.profile_path, 'w185'), alt: '', loading: 'lazy' })
      : h('span', { class: 'initials', text: initials(p.name) })];
  }

  function personCard(p, r) {
    return h('button', { class: 'card', type: 'button', 'data-pid': p.id, onclick: () => openPerson(p, r) },
      h('span', { class: 'ph' }, cardPhoto(p)),
      h('span', { class: 'nm', text: p.name }),
      p.character ? h('span', { class: 'ch', text: p.character }) : null);
  }

  const castSection = (label, people, r) => h('section', { class: 'cast' },
    h('h3', {}, `${label} `, h('span', { class: 'count', text: String(people.length) })),
    people.length
      ? h('ul', { class: 'grid' }, people.map((p) => h('li', {}, personCard(p, r))))
      : h('p', { class: 'muted', text: 'TMDB lists no one here.' }));

  const screenText = (parsed) => h('details', { class: 'screen' },
    h('summary', { text: 'What I read from your screen' }),
    h('pre', { text: parsed.lines.join('\n') }));

  function renderResult(r, how) {
    state.renderId += 1;
    state.photos = new Map();
    const kids = [h('section', { class: 'title' },
      r.poster ? h('img', { class: 'poster', src: photo(r.poster, 'w154'), alt: '' }) : null,
      h('div', {},
        h('h2', { text: r.heading }),
        h('p', { class: 'sub', text: r.sub }),
        r.pick.type === 'tv' ? episodePicker(r) : null,
        h('button', { class: 'link', type: 'button', onclick: () => renderSearch() }, 'Wrong show?')))];
    if (how === 'last') kids.push(h('p', { class: 'note', text: 'I couldn’t read the show’s name on your screen, so this is the last show you looked up.' }));
    if (r.note) kids.push(h('p', { class: 'note', text: r.note }));
    if (r.guests.length) kids.push(castSection(r.season ? 'Guest stars in this episode' : 'Guest stars', r.guests, r));
    kids.push(castSection(r.guests.length ? 'Main cast' : 'Cast', r.main, r));
    if (how !== 'last' && state.parsed?.lines.length) kids.push(screenText(state.parsed));
    main.replaceChildren(...kids);
    window.scrollTo(0, 0);
    betterPhotos(r, state.renderId);
  }

  async function showCast(pick, season, episode, epHint, how) {
    renderLoading('Getting the cast…');
    try {
      const r = await loadCast(pick, season, episode, epHint);
      store.set(LAST_STORE, JSON.stringify({ type: pick.type, id: pick.id, name: r.heading, season: r.season, episode: r.episode }));
      renderResult(r, how);
    } catch (err) {
      renderError(err, () => showCast(pick, season, episode, epHint, how));
    }
  }

  // ---------- actor details ----------

  function fmtDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  }

  function yearsBetween(fromIso, toIso) {
    const [y1, m1, d1] = fromIso.split('-').map(Number);
    const to = toIso ? toIso.split('-').map(Number) : [new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate()];
    return to[0] - y1 - ((to[1] < m1 || (to[1] === m1 && to[2] < d1)) ? 1 : 0);
  }

  function knownFor(credits, r) {
    const seen = new Map();
    for (const c of credits || []) {
      if (c.media_type === r.pick.type && c.id === r.pick.id) continue;
      if (/^(self|himself|herself|themselves)\b/i.test(c.character || '')) continue;
      if ((c.genre_ids || []).some((g) => g === 10767 || g === 10763)) continue; // talk and news shows
      const key = `${c.media_type}:${c.id}`;
      if (!seen.has(key)) seen.set(key, c);
    }
    return [...seen.values()].sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).slice(0, 6);
  }

  function personView(p, r, d) {
    const facts = [];
    if (d?.birthday) {
      facts.push(d.deathday
        ? `Born ${fmtDate(d.birthday)} · died ${fmtDate(d.deathday)}, aged ${yearsBetween(d.birthday, d.deathday)}`
        : `Born ${fmtDate(d.birthday)} · age ${yearsBetween(d.birthday)}`);
    }
    if (d?.place_of_birth) facts.push(d.place_of_birth);
    const imdb = d?.external_ids?.imdb_id || d?.imdb_id;
    const best = state.photos.get(p.id);
    const head = h('div', { class: 'person' },
      h('figure', {},
        best ? h('img', { src: best.src, alt: '' })
          : p.profile_path ? h('img', { src: photo(p.profile_path, 'h632'), alt: '' }) : h('span', { class: 'noimg' }),
        best ? h('figcaption', {}, `${best.label} · `, h('a', { href: best.credit.href }, best.credit.text)) : null),
      h('div', {},
        h('h2', { text: p.name }),
        p.character ? h('p', { class: 'as', text: `as ${p.character}` }) : null,
        h('div', { class: 'facts' }, facts.map((f) => h('p', { text: f }))),
        imdb ? h('p', {}, h('a', { href: `https://www.imdb.com/name/${encodeURIComponent(imdb)}/` }, 'IMDb page')) : null));
    if (!d) return [head, spinner()];
    const kids = [head];
    if (d.biography) {
      const bio = h('p', { class: 'bio clamp', text: d.biography });
      kids.push(bio, h('button', {
        class: 'link', type: 'button',
        onclick: (e) => { bio.classList.toggle('clamp'); e.target.textContent = bio.classList.contains('clamp') ? 'More' : 'Less'; },
      }, 'More'));
    }
    const kf = knownFor(d.combined_credits?.cast, r);
    if (kf.length) {
      kids.push(h('section', { class: 'known' }, h('h3', { text: 'Also in' }), h('ul', {}, kf.map((c) => {
        const title = c.title || c.name;
        const yr = yearOf(c.release_date || c.first_air_date);
        return h('li', {}, h('a', { href: `https://www.themoviedb.org/${c.media_type}/${c.id}` },
          c.poster_path ? h('img', { src: photo(c.poster_path, 'w185'), alt: '', loading: 'lazy' }) : h('span', { class: 'noimg' }),
          h('b', { text: title }),
          h('small', { text: [yr, c.character].filter(Boolean).join(' · ') })));
      }))));
    }
    return kids;
  }

  async function openPerson(p, r) {
    const token = ++sheetToken;
    sheetBody.replaceChildren(...personView(p, r, null));
    sheet.hidden = false;
    requestAnimationFrame(() => sheet.classList.add('open'));
    try {
      const d = await tmdb(`/person/${p.id}`, { append_to_response: 'combined_credits,external_ids' });
      if (token === sheetToken && !sheet.hidden) sheetBody.replaceChildren(...personView(p, r, d));
    } catch (err) {
      if (token === sheetToken) {
        sheetBody.querySelector('.center')?.remove();
        sheetBody.append(h('p', { class: 'err', text: `Couldn’t load details: ${err.message}` }));
      }
    }
  }

  function closeSheet() {
    sheetToken += 1;
    sheet.classList.remove('open');
    sheet.hidden = true;
  }

  // ---------- start ----------

  function readOcrFromHash() {
    const m = /^#ocr=([\s\S]*)$/.exec(location.hash);
    if (!m) return null;
    try { return decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch { return m[1]; }
  }

  async function start() {
    closeSheet();
    const ocr = readOcrFromHash();
    state.parsed = ocr == null ? null : parseScreen(ocr);
    if (!store.get(KEY_STORE)) { renderSetup(); return; }
    if (!state.parsed) { renderSearch(); return; }
    if (!state.parsed.lines.length) {
      renderSearch('', 'Your screenshot had no readable text. Pause the show, tap the screen so the title shows, and press the button again.');
      return;
    }
    renderLoading('Reading your screen…');
    try {
      let pick = await identify(state.parsed);
      let how = 'screen';
      if (!pick && state.parsed.season != null) {
        const last = getLast();
        if (last?.type === 'tv') { pick = last; how = 'last'; }
      }
      if (!pick) {
        const t = state.parsed.titles[0];
        renderSearch(t || '', t ? `I couldn’t match “${t}” to a show. Pick it below or search again.` : 'I couldn’t find a title on your screen. Search for it instead.');
        return;
      }
      await showCast(pick, state.parsed.season, state.parsed.episode, state.parsed.episodeTitle, how);
    } catch (err) {
      renderError(err);
    }
  }

  sheet.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });
  document.getElementById('search-btn').addEventListener('click', () => { closeSheet(); renderSearch(); });
  window.addEventListener('hashchange', start);

  window.actorId = { parseScreen }; // for testing
  start();
}
