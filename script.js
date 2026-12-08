const PLATFORM = "XHamster";
const BASE_URL = "https://xhamster.com";
const GAY_HOME_URL = BASE_URL + "/gay";
const PLUGIN_ID = "74829387479293857";

let config = {};

const DEFAULT_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.5",
    "Referer": GAY_HOME_URL
};

function withPage(url, page) {
    if (!page || page <= 1) return url;
    const clean = url.replace(/([?&])page=\d+/g, "").replace(/[?&]$/, "");
    const sep = clean.includes("?") ? "&" : "?";
    return `${clean}${sep}page=${page}`;
}

function normalizeUrl(url) {
    if (!url) return "";
    if (url.startsWith("//")) return "https:" + url;
    if (url.startsWith("http")) return url;
    return BASE_URL + (url.startsWith("/") ? url : "/" + url);
}

source.enable = function (conf, settings, savedStateStr) {
    config = conf || {};
};

source.getHome = function () {
    return getGayListingPager(GAY_HOME_URL, 1);
};

source.search = function (query, type, order, filters) {
    const cleanQuery = (query || "").trim();
    const gayQuery = cleanQuery
        ? (/\bgay\b/i.test(cleanQuery) ? cleanQuery : `${cleanQuery} gay`)
        : "gay";
    const searchUrl = `${BASE_URL}/search/${encodeURIComponent(gayQuery)}`;
    return getGayListingPager(searchUrl, 1);
};

source.isContentDetailsUrl = function (url) {
    return typeof url === "string" && url.includes("xhamster.com") && url.includes("/videos/");
};

source.getContentDetails = function (url) {
    return fetchVideoDetails(url);
};

source.isChannelUrl = function (url) {
    return typeof url === "string" && (url.includes("/users/") || url.includes("/channels/") || url.includes("/creators/"));
};

source.getChannel = function (url) {
    const fullUrl = normalizeUrl(url);
    const slug = fullUrl.split("/").filter(Boolean).pop() || "creator";
    return new PlatformChannel({
        id: new PlatformID(PLATFORM, slug, config.id || PLUGIN_ID),
        name: slug,
        thumbnail: "",
        banner: "",
        subscribers: 0,
        description: "",
        url: fullUrl,
        links: {}
    });
};

source.getChannelContents = function (url, type, order, filters) {
    const fullUrl = normalizeUrl(url);
    return getGayListingPager(fullUrl, 1);
};

class XHamsterVideoPager extends VideoPager {
    constructor(results, hasMore, baseUrl, page) {
        super(results, hasMore, { baseUrl, page });
    }

    nextPage() {
        return getGayListingPager(this.context.baseUrl, (this.context.page ?? 1) + 1);
    }
}

function getGayListingPager(baseUrl, page) {
    const pageUrl = withPage(baseUrl, page);
    const res = http.GET(pageUrl, DEFAULT_HEADERS, true);

    if (!res.isOk) {
        throw new ScriptException(`Failed to fetch XHamster listing (${res.code})`);
    }

    const html = res.body || "";
    const videos = [];
    const seen = {};

    // 1. JSON-LD itemListElement extraction
    const jsonLdRegex = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
    let ldMatch;
    while ((ldMatch = jsonLdRegex.exec(html)) !== null) {
        try {
            const jsonData = JSON.parse(ldMatch[1]);
            const graphList = Array.isArray(jsonData["@graph"])
                ? jsonData["@graph"].find(x => x && Array.isArray(x.itemListElement))?.itemListElement
                : null;
            const list = Array.isArray(jsonData.itemListElement) ? jsonData.itemListElement : graphList;

            if (Array.isArray(list)) {
                list.forEach(entry => {
                    const item = entry && entry.item ? entry.item : entry;
                    if (!item || !item.url) return;
                    const fullUrl = normalizeUrl(item.url);
                    const vid = extractVideoId(fullUrl);
                    if (seen[vid]) return;
                    seen[vid] = true;

                    const thumbRaw = Array.isArray(item.thumbnailUrl)
                        ? item.thumbnailUrl[0]
                        : (item.thumbnailUrl || item.thumbnail || "");

                    videos.push(new PlatformVideo({
                        id: new PlatformID(PLATFORM, vid, config.id || PLUGIN_ID),
                        name: (item.name || "Untitled").trim(),
                        thumbnails: new Thumbnails([new Thumbnail(normalizeUrl(thumbRaw), 0)]),
                        author: new PlatformAuthorLink(
                            new PlatformID(PLATFORM, "xhamster", config.id || PLUGIN_ID),
                            "XHamster",
                            GAY_HOME_URL,
                            ""
                        ),
                        datetime: Math.floor(Date.now() / 1000),
                        url: fullUrl,
                        duration: parseDuration(item.duration || "")
                    }));
                });
            }
        } catch (e) {}
    }

    // 2. HTML thumb fallback
    const thumbRegex = /<div[^>]*class="[^"]*thumb-list__item[^"]*"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*title="([^"]*)"[\s\S]*?<img[^>]*(?:data-src|src)="([^"]*)"[^>]*>[\s\S]*?(?:<span[^>]*class="[^"]*thumb-image-container__duration[^"]*"[^>]*>([^<]*)<\/span>)?[\s\S]*?<\/div>/g;
    let match;
    while ((match = thumbRegex.exec(html)) !== null && videos.length < 40) {
        const fullUrl = normalizeUrl(match[1]);
        const vid = extractVideoId(fullUrl);
        if (seen[vid]) continue;
        seen[vid] = true;

        videos.push(new PlatformVideo({
            id: new PlatformID(PLATFORM, vid, config.id || PLUGIN_ID),
            name: (match[2] || "").trim(),
            thumbnails: new Thumbnails([new Thumbnail(normalizeUrl(match[3] || ""), 0)]),
            author: new PlatformAuthorLink(
                new PlatformID(PLATFORM, "xhamster", config.id || PLUGIN_ID),
                "XHamster",
                GAY_HOME_URL,
                ""
            ),
            datetime: Math.floor(Date.now() / 1000),
            url: fullUrl,
            duration: parseDuration((match[4] || "").trim())
        }));
    }

    const hasNext = /rel="next"|class="[^"]*next[^"]*"/i.test(html) && videos.length > 0;
    return new XHamsterVideoPager(videos, hasNext, baseUrl, page);
}

function fetchVideoDetails(url) {
    const fullUrl = normalizeUrl(url);
    const res = http.GET(fullUrl, DEFAULT_HEADERS, true);

    if (!res.isOk) {
        throw new ScriptException(`Failed to fetch video details (${res.code})`);
    }

    const html = res.body || "";
    const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/i) || html.match(/<title>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s*-\s*xHamster.*$/i, "").trim() : "Untitled";

    const hlsSources = [];
    const mp4Sources = [];

    const m3u8Matches = html.match(/https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/gi) || [];
    const uniqueM3u8 = [...new Set(m3u8Matches.map(u => u.replace(/\\u002F/g, "/").replace(/\\\//g, "/")))];
    uniqueM3u8.forEach((streamUrl, idx) => {
        hlsSources.push(new HLSSource({
            name: idx === 0 ? "HLS Auto" : `HLS ${idx + 1}`,
            url: streamUrl,
            duration: 0,
            priority: idx === 0
        }));
    });

    const mp4Matches = html.match(/https?:\/\/[^"'\s\\]+\.mp4[^"'\s\\]*/gi) || [];
    const uniqueMp4 = [...new Set(mp4Matches.map(u => u.replace(/\\u002F/g, "/").replace(/\\\//g, "/")))];
    uniqueMp4.forEach((streamUrl, idx) => {
        mp4Sources.push(new VideoUrlSource({
            name: `MP4 ${idx + 1}`,
            url: streamUrl,
            container: "mp4",
            duration: 0
        }));
    });

    const thumbMatch = html.match(/property="og:image"[^>]*content="([^"]+)"/i);
    const thumbnail = thumbMatch ? normalizeUrl(thumbMatch[1]) : "";

    return new PlatformVideoDetails({
        id: new PlatformID(PLATFORM, extractVideoId(fullUrl), config.id || PLUGIN_ID),
        name: title,
        thumbnails: new Thumbnails([new Thumbnail(thumbnail, 0)]),
        author: new PlatformAuthorLink(
            new PlatformID(PLATFORM, "xhamster", config.id || PLUGIN_ID),
            "XHamster",
            GAY_HOME_URL,
            ""
        ),
        datetime: Math.floor(Date.now() / 1000),
        description: "",
        url: fullUrl,
        duration: 0,
        viewCount: 0,
        isLive: false,
        video: new VideoSourceDescriptor(mp4Sources),
        hls: hlsSources.length > 0 ? hlsSources[0] : null
    });
}

function extractVideoId(url) {
    const match = url.match(/\/videos\/([^\/\?#]+)/);
    if (match) return match[1];
    const tail = url.split("/").filter(Boolean).pop() || url;
    return tail.split("-").pop() || tail;
}

function parseDuration(durationStr) {
    if (!durationStr) return 0;
    const isoMatch = String(durationStr).match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
    if (isoMatch) {
        return (parseInt(isoMatch[1] || 0, 10) * 3600) +
               (parseInt(isoMatch[2] || 0, 10) * 60) +
               parseInt(isoMatch[3] || 0, 10);
    }
    const parts = String(durationStr).trim().split(":").reverse();
    let seconds = 0;
    if (parts[0]) seconds += parseInt(parts[0], 10) || 0;
    if (parts[1]) seconds += (parseInt(parts[1], 10) || 0) * 60;
    if (parts[2]) seconds += (parseInt(parts[2], 10) || 0) * 3600;
    return seconds;
}

source;
