// Automatischer AniList Fortsetzungs- & Genre-Scanner für GitHub Actions
// Liest alle Animes aus index.html und schreibt den fertigen Cache in radar-cache.json.
// Keine externen npm-Pakete nötig (benötigt Node.js 18+).

import fs from "node:fs";
import path from "node:path";

const ANILIST_ENDPOINT = "https://graphql.anilist.co";
const INDEX_HTML_PATH = path.resolve("index.html");
const ANIME_DATA_JSON_PATH = path.resolve("anime-data.json");
const OUTPUT_JSON_PATH = path.resolve("radar-cache.json");

const ANILIST_SEARCH_QUERY = `
  query ($search: String) {
    Page(perPage: 10) {
      media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        id
        format
        status
        episodes
        season
        seasonYear
        genres
        startDate { year month day }
        siteUrl
        title { romaji english native }
        coverImage { medium large }
        synonyms
        relations {
          edges {
            relationType
            node {
              id
              type
              format
              status
              episodes
              season
              seasonYear
              startDate { year month day }
              siteUrl
              title { romaji english }
              coverImage { medium large }
              relations {
                edges {
                  relationType
                  node {
                    id
                    type
                    format
                    status
                    episodes
                    season
                    seasonYear
                    startDate { year month day }
                    siteUrl
                    title { romaji english }
                    coverImage { medium large }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const ANILIST_BY_ID_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id
      relations {
        edges {
          relationType
          node {
            id
            type
            format
            status
            episodes
            season
            seasonYear
            startDate { year month day }
            siteUrl
            title { romaji english }
            coverImage { medium large }
            relations {
              edges {
                relationType
                node {
                  id
                  type
                  format
                  status
                  episodes
                  season
                  seasonYear
                  startDate { year month day }
                  siteUrl
                  title { romaji english }
                  coverImage { medium large }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const BRIDGE_FORMATS = new Set(["TV", "ONA", "MOVIE", "TV_SHORT", "OVA", "SPECIAL"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeTitleForMatch(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Verhindert, dass Naruto Classic / Shippuden in Boruto-Ankündigungen reinläuft
function isBlockedCrossSeries(queryName, node) {
  const qLow = String(queryName || "").toLowerCase();
  const titleLow = `${node?.title?.english || ""} ${node?.title?.romaji || ""}`.toLowerCase();
  if (qLow.includes("naruto") && !qLow.includes("boruto") && titleLow.includes("boruto")) {
    return true;
  }
  return false;
}

function scoreAnimeCandidate(queryRaw, candidate) {
  if (isBlockedCrossSeries(queryRaw, candidate)) return -1;
  const q = normalizeTitleForMatch(queryRaw);
  if (!q) return -1;
  const qTokens = q.split(" ").filter(Boolean);

  const primaryTitles = [
    candidate.title?.english,
    candidate.title?.romaji
  ].map(normalizeTitleForMatch).filter(Boolean);

  const synonymTitles = (Array.isArray(candidate.synonyms) ? candidate.synonyms : [])
    .map(normalizeTitleForMatch).filter(Boolean);

  const scoreList = (list, factor) => {
    let best = 0;
    for (const t of list) {
      if (t === q) {
        best = Math.max(best, Math.round(120 * factor));
      } else if (t.startsWith(q + " ") || q.startsWith(t + " ")) {
        best = Math.max(best, Math.round(80 * factor));
      } else if (t.includes(q) || q.includes(t)) {
        best = Math.max(best, Math.round(60 * factor));
      } else {
        const tTokens = new Set(t.split(" ").filter(Boolean));
        const overlap = qTokens.filter((w) => tTokens.has(w)).length;
        if (overlap > 0) {
          const ratio = overlap / Math.max(qTokens.length, tTokens.size);
          best = Math.max(best, Math.round(ratio * 55 * factor));
        }
      }
    }
    return best;
  };

  // Haupttitel zählen voll (1.0), Synonyme nur abgeschwächt (0.55)
  const bestTitleScore = Math.max(
    scoreList(primaryTitles, 1.0),
    scoreList(synonymTitles, 0.55)
  );

  if (bestTitleScore < 20) return -1;

  let formatBonus = 0;
  if (candidate.format === "TV") formatBonus = 18;
  else if (candidate.format === "ONA") formatBonus = 8;
  else if (candidate.format === "MOVIE") formatBonus = 4;
  else if (candidate.format === "MUSIC" || candidate.format === "SPECIAL") formatBonus = -20;

  return bestTitleScore + formatBonus;
}

function isValidFutureAnnouncement(s) {
  if (!s || s.status !== "NOT_YET_RELEASED") return false;

  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const curDay = now.getDate();

  const d = s.startDate || {};
  if (d.year) {
    if (d.year < curYear) return false;
    if (d.year === curYear && d.month && d.month < curMonth) return false;
    if (d.year === curYear && d.month === curMonth && d.day && d.day < curDay) return false;
  } else if (s.seasonYear) {
    if (s.seasonYear < curYear) return false;
    if (s.seasonYear === curYear && s.season) {
      const seasonEndMonth = { WINTER: 3, SPRING: 6, SUMMER: 9, FALL: 12 };
      if ((seasonEndMonth[s.season] || 12) < curMonth) return false;
    }
  }
  return true;
}

function getSequelSortKey(s) {
  const seasonToMonth = { WINTER: 1, SPRING: 4, SUMMER: 7, FALL: 10 };
  const d = s.startDate || {};
  if (d.year) {
    const m = d.month || seasonToMonth[s.season] || 12;
    const day = d.day || 28;
    return d.year * 10000 + m * 100 + day;
  }
  if (s.seasonYear) {
    const m = seasonToMonth[s.season] || 12;
    return s.seasonYear * 10000 + m * 100 + 28;
  }
  return 99999999;
}

function toSequelObject(n) {
  return {
    anilistId: n.id,
    title: n.title?.english || n.title?.romaji || "Unbekannter Titel",
    status: n.status || "FINISHED",
    format: n.format || "TV",
    episodes: n.episodes || null,
    season: n.season || null,
    seasonYear: n.seasonYear || null,
    startDate: n.startDate || null,
    siteUrl: n.siteUrl || "",
    cover: n.coverImage?.large || n.coverImage?.medium || ""
  };
}

function pickBestLatestAnnouncement(candidates) {
  if (!candidates || candidates.length === 0) return null;
  const byId = new Map();
  for (const c of candidates) {
    if (c && c.anilistId && !byId.has(c.anilistId)) {
      byId.set(c.anilistId, c);
    }
  }
  const unique = Array.from(byId.values());
  const mainFormats = unique.filter((c) => c.format !== "MUSIC" && c.format !== "SPECIAL");
  const pool = mainFormats.length > 0 ? mainFormats : unique;
  const fmtWeight = { TV: 0, MOVIE: 1, ONA: 2, TV_SHORT: 3, OVA: 4, SPECIAL: 5, MUSIC: 6 };

  pool.sort((a, b) => {
    const fa = fmtWeight[a.format] ?? 9;
    const fb = fmtWeight[b.format] ?? 9;
    if (fa !== fb) return fa - fb;
    const ka = getSequelSortKey(a);
    const kb = getSequelSortKey(b);
    if (ka !== kb) return ka - kb;
    return (b.anilistId || 0) - (a.anilistId || 0);
  });
  return pool[0];
}

function collectFromRelations(edges, visited, announcedList, nextFetchIds, animeName) {
  if (!Array.isArray(edges)) return;
  for (const edge of edges) {
    const rel = edge.relationType;
    const n = edge.node;
    if (!n || n.type !== "ANIME") continue;
    if (isBlockedCrossSeries(animeName, n)) continue;

    const isSequel = rel === "SEQUEL";
    const isAltMatch = (rel === "ALTERNATIVE" || rel === "SIDE_STORY") &&
      n.status === "NOT_YET_RELEASED" &&
      scoreAnimeCandidate(animeName, n) >= 50;

    if (!isSequel && !isAltMatch) continue;
    if (visited.has(n.id)) continue;
    visited.add(n.id);

    const obj = toSequelObject(n);
    if (isValidFutureAnnouncement(obj)) {
      announcedList.push(obj);
      continue;
    }

    const subEdges = n.relations?.edges;
    if (Array.isArray(subEdges) && subEdges.length > 0) {
      for (const subEdge of subEdges) {
        const subRel = subEdge.relationType;
        const sn = subEdge.node;
        if (!sn || sn.type !== "ANIME") continue;
        if (isBlockedCrossSeries(animeName, sn)) continue;
        const subIsSequel = subRel === "SEQUEL";
        const subIsAlt = (subRel === "ALTERNATIVE" || subRel === "SIDE_STORY") &&
          sn.status === "NOT_YET_RELEASED" &&
          scoreAnimeCandidate(animeName, sn) >= 50;
        if (!subIsSequel && !subIsAlt) continue;
        if (visited.has(sn.id)) continue;
        visited.add(sn.id);

        const subObj = toSequelObject(sn);
        if (isValidFutureAnnouncement(subObj)) {
          announcedList.push(subObj);
        } else if (BRIDGE_FORMATS.has(sn.format)) {
          nextFetchIds.push(sn.id);
        }
      }
    } else if (BRIDGE_FORMATS.has(n.format)) {
      nextFetchIds.push(n.id);
    }
  }
}

async function anilistPost(query, variables) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(ANILIST_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "AnimeListe-Radar-Bot/1.0"
        },
        body: JSON.stringify({ query, variables })
      });
      if (res.status === 429) {
        const retryAfter = parseInt(res.headers.get("Retry-After") || "0", 10);
        const waitMs = retryAfter > 0 ? (retryAfter * 1000 + 1000) : (5000 * (attempt + 1));
        console.log(`  [Rate-Limit 429] Warte ${Math.round(waitMs / 1000)}s...`);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) {
        console.warn(`  [HTTP ${res.status}] Versuch ${attempt + 1}`);
        await sleep(2000 * (attempt + 1));
        continue;
      }
      const remaining = parseInt(res.headers.get("X-RateLimit-Remaining") || "30", 10);
      const json = await res.json();
      if (remaining <= 2) {
        await sleep(3500);
      }
      return { ok: true, data: json };
    } catch (err) {
      console.warn(`  [Netzwerkfehler] ${err.message} (Versuch ${attempt + 1})`);
      await sleep(2500 * (attempt + 1));
    }
  }
  return { ok: false, data: null };
}

async function fetchDataForAnime(rawName) {
  // Für zusammengefasste Slots (z. B. "Fate/Zero, Fate/Stay Night, ...") ersten Titel nutzen
  const searchName = rawName.includes(",") ? rawName.split(",")[0].trim() : rawName;

  const searchRes = await anilistPost(ANILIST_SEARCH_QUERY, { search: searchName });
  if (!searchRes.ok) return null;

  const candidates = searchRes.data?.data?.Page?.media;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { sequels: [], genres: [] };
  }

  const scored = candidates
    .map((c) => ({ node: c, score: scoreAnimeCandidate(searchName, c) }))
    .filter((x) => x.score >= 20)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { sequels: [], genres: [] };
  }

  // Genres vom besten Haupttreffer übernehmen
  const genres = Array.isArray(scored[0].node.genres) ? scored[0].node.genres : [];

  const hasExactMatch = scored[0].score >= 120;
  const relevant = hasExactMatch
    ? scored.filter((x) => x.score >= 85)
    : scored;

  const visited = new Set();
  const announcedList = [];
  let nextFetchIds = [];

  for (const item of relevant) {
    const c = item.node;
    if (item.score >= 50) {
      const obj = toSequelObject(c);
      if (isValidFutureAnnouncement(obj)) {
        announcedList.push(obj);
        visited.add(c.id);
      }
    }
  }

  const seeds = relevant.slice(0, hasExactMatch ? 1 : 3).map((x) => x.node);
  for (const seed of seeds) {
    visited.add(seed.id);
    collectFromRelations(seed.relations?.edges, visited, announcedList, nextFetchIds, searchName);
  }

  let hop = 0;
  const MAX_HOPS = 12;
  while (nextFetchIds.length > 0 && hop < MAX_HOPS && announcedList.length === 0) {
    const batch = nextFetchIds.slice(0, 2);
    nextFetchIds = [];
    hop += 2;

    for (const nextId of batch) {
      await sleep(1100);
      const hopRes = await anilistPost(ANILIST_BY_ID_QUERY, { id: nextId });
      if (!hopRes.ok) continue;
      const edges = hopRes.data?.data?.Media?.relations?.edges || [];
      collectFromRelations(edges, visited, announcedList, nextFetchIds, searchName);
    }
  }

  const latest = pickBestLatestAnnouncement(announcedList);
  return {
    anilistId: scored[0].node.id || null,
    sequels: latest ? [latest] : [],
    genres
  };
}


const ANILIST_CALENDAR_QUERY = `
  query ($page: Int, $start: Int, $end: Int) {
    Page(page: $page, perPage: 50) {
      pageInfo { hasNextPage }
      airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
        id
        airingAt
        episode
        media {
          id
          isAdult
          format
          episodes
          season
          seasonYear
          siteUrl
          popularity
          title { romaji english }
          coverImage { large medium }
        }
      }
    }
  }
`;

function getMondayOfCurrentWeekUtc() {
  const now = new Date();
  const day = now.getUTCDay(); // 0=So, 1=Mo, ..., 6=Sa
  const diffToMon = day === 0 ? -6 : 1 - day;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + diffToMon, 0, 0, 0, 0));
}

async function fetchReleaseCalendar2Weeks() {
  const mon = getMondayOfCurrentWeekUtc();
  // Lädt aktuelle Woche (Mo-So) + nächste Woche (Mo-So) = 14 Tage
  const startSec = Math.floor(mon.getTime() / 1000);
  const endSec = Math.floor((mon.getTime() + 14 * 86400000) / 1000) - 1;
  const all = [];

  for (let page = 1; page <= 6; page++) {
    let json = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(ANILIST_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({
            query: ANILIST_CALENDAR_QUERY,
            variables: { page, start: startSec, end: endSec }
          })
        });
        if (res.status === 429) {
          await sleep(4000 * (attempt + 1));
          continue;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        json = await res.json();
        break;
      } catch (err) {
        if (attempt === 2) throw err;
        await sleep(2000);
      }
    }

    const pageData = json?.data?.Page;
    const schedules = pageData?.airingSchedules || [];
    for (const s of schedules) {
      const m = s.media;
      if (!m || m.isAdult) continue;
      if (!["TV", "ONA", "TV_SHORT"].includes(m.format)) continue;
      all.push({
        scheduleId: s.id,
        airingAt: s.airingAt,
        episode: s.episode,
        anilistId: m.id,
        title: m.title?.english || m.title?.romaji || "Unbekannt",
        titleRomaji: m.title?.romaji || "",
        format: m.format,
        episodes: m.episodes || null,
        season: m.season || null,
        seasonYear: m.seasonYear || null,
        siteUrl: m.siteUrl || `https://anilist.co/anime/${m.id}`,
        cover: m.coverImage?.large || m.coverImage?.medium || "",
        popularity: m.popularity || 0
      });
    }
    if (!pageData?.pageInfo?.hasNextPage) break;
    await sleep(1200);
  }

  return {
    updatedAt: Date.now(),
    startSec,
    endSec,
    items: all
  };
}


const ANILIST_RECS_QUERY = `
  query ($search: String, $perPage: Int) {
    Media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      id
      title { english romaji }
      recommendations(sort: RATING_DESC, perPage: $perPage) {
        nodes {
          rating
          mediaRecommendation {
            id
            isAdult
            format
            episodes
            seasonYear
            averageScore
            genres
            siteUrl
            title { english romaji }
            coverImage { large medium }
          }
        }
      }
    }
  }
`;

async function fetchRecommendationsForTopAnimes(animes, nextItems = {}) {
  const minRating = 5;
  const watchedIds = new Set();
  for (const a of animes) {
    if ((a.status || "geschaut") !== "offen") {
      const cached = nextItems[String(a.id)];
      if (cached && cached.anilistId) watchedIds.add(Number(cached.anilistId));
    }
  }
  const eligibleSources = animes
    .filter((a) => (a.status || "geschaut") !== "offen" && (parseFloat(a.rating) || 0) >= minRating)
    .slice()
    .sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0) || (Number(a.id) - Number(b.id)));

  console.log(`  Gefundene Animes mit Rating >= ${minRating}: ${eligibleSources.length}`);

  const map = new Map();
  for (let i = 0; i < eligibleSources.length; i++) {
    const src = eligibleSources[i];
    const cleanSearch = String(src.name || "").includes(",")
      ? String(src.name).split(",")[0].trim()
      : String(src.name || "").trim();
    if (!cleanSearch) continue;

    process.stdout.write(`  [Recs ${i + 1}/${eligibleSources.length}] ${src.name.slice(0, 40)} (${src.rating}/10) ... `);
    const res = await anilistPost(ANILIST_RECS_QUERY, { search: cleanSearch, perPage: 10 });
    if (!res.ok) {
      console.log("FEHLER");
    } else {
      const mediaId = res.data?.data?.Media?.id;
      if (mediaId) watchedIds.add(mediaId);
      const nodes = res.data?.data?.Media?.recommendations?.nodes || [];
      let added = 0;
      for (const n of nodes) {
        const m = n?.mediaRecommendation;
        if (!m || !m.id || m.isAdult) continue;
        const titleEn = m.title?.english || m.title?.romaji || "Unbekannt";
        const titleRo = m.title?.romaji || "";
        const votes = Math.max(1, Number(n.rating || 0));
        if (!map.has(m.id)) {
          map.set(m.id, {
            anilistId: m.id,
            title: titleEn,
            titleRomaji: titleRo,
            cover: m.coverImage?.large || m.coverImage?.medium || "",
            format: m.format || "TV",
            episodes: m.episodes || null,
            seasonYear: m.seasonYear || null,
            averageScore: m.averageScore || null,
            genres: Array.isArray(m.genres) ? m.genres : [],
            siteUrl: m.siteUrl || `https://anilist.co/anime/${m.id}`,
            basedOn: [src.name],
            basedOnIds: [src.id],
            recVotes: votes
          });
        } else {
          const existing = map.get(m.id);
          if (!existing.basedOn.includes(src.name)) existing.basedOn.push(src.name);
          if (!existing.basedOnIds.includes(src.id)) existing.basedOnIds.push(src.id);
          existing.recVotes += votes;
        }
        added++;
      }
      console.log(`${added} Treffer`);
    }
    if (i < eligibleSources.length - 1) await sleep(1600);
  }

  const items = Array.from(map.values()).sort((a, b) => {
    if (b.basedOn.length !== a.basedOn.length) return b.basedOn.length - a.basedOn.length;
    if (b.recVotes !== a.recVotes) return b.recVotes - a.recVotes;
    return (b.averageScore || 0) - (a.averageScore || 0);
  });

  const filteredItems = items.filter((it) => !watchedIds.has(Number(it.anilistId)));
  return {
    updatedAt: Date.now(),
    minRating,
    sourceCount: eligibleSources.length,
    watchedAnilistIds: Array.from(watchedIds),
    items: filteredItems
  };
}


const ANILIST_MANGA_QUERY = `
  query ($search: String) {
    Media(search: $search, type: MANGA, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      id
      volumes
      chapters
      status
      genres
      coverImage { large medium }
      title { english romaji native }
    }
  }
`;

async function fetchMangaDexVolumeCount(title) {
  try {
    const searchUrl = `https://api.mangadex.org/manga?title=${encodeURIComponent(title)}&limit=5&order[relevance]=desc`;
    const res = await fetch(searchUrl, {
      headers: { "Accept": "application/json", "User-Agent": "AnimeMangaListeBot/1.0" }
    });
    if (!res.ok) return 0;
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : [];
    if (list.length === 0) return 0;

    const target = title.toLowerCase().replace(/[^a-z0-9]/g, "");
    let best = list[0];
    for (const m of list) {
      const titles = Object.values(m?.attributes?.title || {});
      if (titles.some(t => String(t).toLowerCase().replace(/[^a-z0-9]/g, "") === target)) {
        best = m;
        break;
      }
    }

    let maxVol = parseInt(best?.attributes?.lastVolume, 10) || 0;
    const aggUrl = `https://api.mangadex.org/manga/${best.id}/aggregate`;
    const aggRes = await fetch(aggUrl, {
      headers: { "Accept": "application/json", "User-Agent": "AnimeMangaListeBot/1.0" }
    });
    if (aggRes.ok) {
      const aggJson = await aggRes.json();
      const volsObj = aggJson?.volumes || {};
      for (const k of Object.keys(volsObj)) {
        const n = Math.floor(Number(k));
        if (Number.isFinite(n) && n > maxVol && n <= 300) {
          maxVol = n;
        }
      }
    }
    return maxVol;
  } catch (err) {
    console.warn(`MangaDex Fallback Fehler für "${title}":`, err.message);
    return 0;
  }
}

async function fetchDataForManga(mangaName) {
  const cleanTitle = String(mangaName || "").split(",")[0].trim();
  let anilistId = null;
  let totalVolumes = 0;
  let chapters = 0;
  let status = "";
  let genres = [];
  let cover = "";
  let source = "anilist";

  try {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ query: ANILIST_MANGA_QUERY, variables: { search: cleanTitle } })
    });
    if (res.ok) {
      const json = await res.json();
      const media = json?.data?.Media;
      if (media) {
        anilistId = media.id || null;
        totalVolumes = parseInt(media.volumes, 10) || 0;
        chapters = parseInt(media.chapters, 10) || 0;
        status = media.status || "";
        genres = Array.isArray(media.genres) ? media.genres : [];
        cover = media.coverImage?.large || media.coverImage?.medium || "";
      }
    }
  } catch (err) {
    console.warn(`AniList Manga Fehler für "${cleanTitle}":`, err.message);
  }

  // Bei laufenden Mangas (z. B. One Piece) liefert AniList volumes=null -> MangaDex Fallback
  if (totalVolumes === 0) {
    const mdVols = await fetchMangaDexVolumeCount(cleanTitle);
    if (mdVols > 0) {
      totalVolumes = mdVols;
      source = "anilist+mangadex";
    }
  }

  if (!anilistId && totalVolumes === 0) return null;
  return { anilistId, totalVolumes, chapters, status, genres, cover, source };
}

async function main() {
  let allItems = null;
  if (fs.existsSync(ANIME_DATA_JSON_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ANIME_DATA_JSON_PATH, "utf-8"));
      if (parsed && Array.isArray(parsed.animeList) && parsed.animeList.length > 0) {
        allItems = parsed.animeList;
        console.log(`Lese Anime-Liste aus anime-data.json (${allItems.length} Einträge).`);
      }
    } catch (e) {
      console.warn("Konnte anime-data.json nicht lesen, nutze Fallback index.html:", e.message);
    }
  }

  if (!allItems) {
    if (!fs.existsSync(INDEX_HTML_PATH)) {
      throw new Error("Weder anime-data.json noch index.html wurde im Hauptverzeichnis gefunden.");
    }
    const html = fs.readFileSync(INDEX_HTML_PATH, "utf-8");
    const match = html.match(/const INITIAL_ANIME_DATA = (\[[\s\S]*?\]);/);
    if (!match) {
      throw new Error("INITIAL_ANIME_DATA konnte nicht aus index.html gelesen werden.");
    }
    allItems = JSON.parse(match[1]);
    console.log(`Lese Anime-Liste aus index.html (${allItems.length} Einträge).`);
  }
  const animes = allItems.filter((item) => (item.mediaType || "anime") === "anime");
  console.log(`Starte AniList-Scan (Fortsetzungen + Genres) für ${animes.length} Animes...`);

  const mangas = allItems.filter((item) => (item.mediaType || "anime") === "manga");

  let prevItems = {};
  let prevMangaVolumes = {};
  if (fs.existsSync(OUTPUT_JSON_PATH)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUTPUT_JSON_PATH, "utf-8"));
      if (prev && prev.items) prevItems = prev.items;
      if (prev && prev.mangaVolumes) prevMangaVolumes = prev.mangaVolumes;
    } catch {}
  }

  const now = Date.now();
  const nextItems = {};
  let foundCount = 0;

  for (let i = 0; i < animes.length; i++) {
    const anime = animes[i];
    const idKey = String(anime.id);
    process.stdout.write(`[${i + 1}/${animes.length}] ${anime.name.slice(0, 45)} ... `);

    const res = await fetchDataForAnime(anime.name);
    if (res === null) {
      console.log("FEHLER (behalte alten Stand)");
      if (prevItems[idKey]) nextItems[idKey] = prevItems[idKey];
    } else {
      nextItems[idKey] = {
        animeName: anime.name,
        anilistId: res.anilistId || null,
        checkedAt: now,
        genres: res.genres,
        sequels: res.sequels
      };
      if (res.sequels.length > 0) {
        foundCount++;
        console.log(`GEFUNDEN: ${res.sequels[0].title} | Genres: ${res.genres.join(", ")}`);
      } else {
        console.log(`keine Ankündigung | Genres: ${res.genres.join(", ")}`);
      }
    }

    await sleep(1600);
  }

  console.log("\nLade wöchentlichen Release-Kalender (aktuelle & nächste Woche) von AniList...");
  let releaseCalendar = null;
  try {
    releaseCalendar = await fetchReleaseCalendar2Weeks();
    console.log(`Release-Kalender geladen: ${releaseCalendar.items.length} Folgen.`);
  } catch (err) {
    console.error("Release-Kalender Fehler (behalte ggf. alten Stand):", err.message);
    if (fs.existsSync(OUTPUT_JSON_PATH)) {
      try {
        const prev = JSON.parse(fs.readFileSync(OUTPUT_JSON_PATH, "utf-8"));
        if (prev && prev.releaseCalendar) releaseCalendar = prev.releaseCalendar;
      } catch {}
    }
  }

  console.log("\nLade personalisierte Empfehlungen (alle Animes ab Rating 5.0) von AniList...");
  let recommendations = null;
  try {
    recommendations = await fetchRecommendationsForTopAnimes(animes, nextItems);
    console.log(`Empfehlungen geladen: ${recommendations.items.length} Titel.`);
  } catch (err) {
    console.error("Empfehlungen Fehler (behalte ggf. alten Stand):", err.message);
    if (fs.existsSync(OUTPUT_JSON_PATH)) {
      try {
        const prev = JSON.parse(fs.readFileSync(OUTPUT_JSON_PATH, "utf-8"));
        if (prev && prev.recommendations) recommendations = prev.recommendations;
      } catch {}
    }
  }

  const nextMangaVolumes = {};
  if (mangas.length > 0) {
    console.log(`\nStarte Manga-Bände-Scan (AniList + MangaDex) für ${mangas.length} Mangas...`);
    for (let i = 0; i < mangas.length; i++) {
      const manga = mangas[i];
      const idKey = String(manga.id);
      process.stdout.write(`[Manga ${i + 1}/${mangas.length}] ${manga.name.slice(0, 45)} ... `);
      const res = await fetchDataForManga(manga.name);
      if (res === null) {
        console.log("FEHLER (behalte alten Stand)");
        if (prevMangaVolumes[idKey]) nextMangaVolumes[idKey] = prevMangaVolumes[idKey];
      } else {
        const prevVols = parseInt(prevMangaVolumes[idKey]?.totalVolumes, 10) || 0;
        const finalVols = Math.max(res.totalVolumes, prevVols);
        nextMangaVolumes[idKey] = {
          mangaName: manga.name,
          anilistId: res.anilistId,
          totalVolumes: finalVols,
          chapters: res.chapters,
          status: res.status,
          genres: res.genres,
          cover: res.cover,
          source: res.source,
          checkedAt: now
        };
        console.log(`${finalVols} Bände (${res.source})`);
      }
      await sleep(1200);
    }
  }

  const output = {
    updatedAt: now,
    source: "github-actions",
    totalAnimes: animes.length,
    totalMangas: mangas.length,
    foundCount,
    items: nextItems,
    mangaVolumes: nextMangaVolumes,
    releaseCalendar,
    recommendations
  };

  fs.writeFileSync(OUTPUT_JSON_PATH, JSON.stringify(output, null, 2) + "\n", "utf-8");
  console.log(`\nFertig! ${foundCount} Ankündigungen, Genres, Release-Kalender & Empfehlungen in radar-cache.json gespeichert.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
