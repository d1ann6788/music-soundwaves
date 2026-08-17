import { MusicProvider } from './MusicProvider.js';

/* ================================================================
   JamendoProvider — logika dari `jamendoRequest`/`searchJamendo` lama
   di app-api.js, dipindah ke server. Jamendo Client ID juga sekarang
   dari environment variable, bukan input user (walau kuota Jamendo
   jauh lebih longgar dari YouTube, tetap dipindah untuk konsistensi
   arsitektur provider dan supaya tidak ada API key APA PUN lagi yang
   tersisa di frontend — PRIORITAS 4 checklist).
   ================================================================ */
export class JamendoProvider extends MusicProvider {
  get name(){ return 'jamendo'; }

  constructor(clientId = process.env.JAMENDO_CLIENT_ID){
    super();
    this.clientId = clientId;
  }

  isConfigured(){ return !!this.clientId; }

  async _request(params){
    if(!this.clientId) return { error: 'JAMENDO_CLIENT_ID belum dikonfigurasi di server', results: [] };
    const qs = new URLSearchParams({
      client_id: this.clientId, format: 'json', audioformat: 'mp32', imagesize: '300', include: 'musicinfo', ...params
    });
    const res = await fetch(`https://api.jamendo.com/v3.0/tracks/?${qs.toString()}`);
    const data = await res.json();
    if(data.headers && data.headers.status === 'failed'){
      const err = new Error(data.headers.error_message || 'Permintaan ditolak Jamendo');
      err.code = data.headers.code0;
      throw err;
    }
    const results = (data.results || []).map(t => ({
      id: String(t.id),
      title: t.name,
      channel: t.artist_name,
      thumb: t.image || t.album_image || null,
      audio: t.audio,
      source: 'jamendo',
      downloadUrl: (t.audiodownload_allowed && t.audiodownload) ? t.audiodownload : null,
      tags: (t.musicinfo && t.musicinfo.tags && t.musicinfo.tags.genres) ? t.musicinfo.tags.genres : [],
      duration: typeof t.duration === 'number' ? t.duration : null
    })).filter(t => t.audio);
    return { results };
  }

  async search(query, { duration, tags, pageToken } = {}){
    const offset = typeof pageToken === 'number' ? pageToken : 0;
    const params = { search: query, limit: 24, offset };
    if(duration === 'short') params.durationbetween = '0_180';
    else if(duration === 'medium') params.durationbetween = '180_360';
    else if(duration === 'long') params.durationbetween = '360_3600';
    if(tags) params.tags = tags;

    const res = await this._request(params);
    // Jamendo tidak mengembalikan total count — dianggap "masih ada lagi" selama
    // hasil yang kembali persis sama dengan limit (24). Kalau kurang, itu halaman terakhir.
    const hasMore = res.results.length === 24;
    return {
      results: res.results,
      nextPageToken: hasMore ? offset + res.results.length : null,
      hasMore,
      quotaCost: 0 // Jamendo tidak punya kuota harian seketat YouTube — tidak perlu dilacak sama detailnya
    };
  }

  async getTrack(id){
    const res = await this._request({ id });
    return res.results?.[0] || null;
  }

  /**
   * Passthrough generik untuk parameter Jamendo apa pun (artist_name, tags,
   * id, order, dst) — dipakai untuk kebutuhan di luar "pencarian dengan query
   * teks user" (halaman artis, lagu terkait, radio mode, ambil-1-track-by-id
   * untuk shared link). Tetap lewat SATU pintu (_request) yang sama supaya
   * API key tetap cuma ada di server, konsisten dengan search()/byGenre()/trending().
   */
  async raw(params){
    return this._request(params);
  }

  async byGenre(tag, limit = 12){
    const res = await this._request({ tags: tag, order: 'popularity_month', limit });
    return res.results;
  }

  async trending(limit = 12){
    const res = await this._request({ order: 'popularity_month', limit });
    return res.results;
  }
}
