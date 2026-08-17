import { MusicProvider } from './MusicProvider.js';

/* ================================================================
   YouTubeProvider — SELURUH logika yang dulu ada di app-api.js
   (searchYouTube, mapping response, deteksi "- Topic" channel resmi)
   dipindah ke sini APA ADANYA secara perilaku, cuma sekarang jalan
   di server dengan API key dari environment variable, BUKAN dari
   input user di frontend. Ini menutup PRIORITAS 1 & 4 dari checklist:
   key tidak lagi pernah dikirim ke browser sama sekali.
   ================================================================ */
export class YouTubeProvider extends MusicProvider {
  get name(){ return 'youtube'; }

  constructor(apiKey = process.env.YOUTUBE_API_KEY){
    super();
    this.apiKey = apiKey;
  }

  isConfigured(){ return !!this.apiKey; }

  async search(query, { duration, pageToken } = {}){
    if(!this.apiKey) return { error: 'YOUTUBE_API_KEY belum dikonfigurasi di server', results: [], hasMore: false, nextPageToken: null };

    const params = new URLSearchParams({
      part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '24',
      q: query, key: this.apiKey
    });
    if(duration) params.set('videoDuration', duration); // short (<4mnt) / medium (4-20mnt) / long (>20mnt) — parameter resmi YouTube
    if(pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`);
    const data = await res.json();
    // 1 panggilan search.list = 100 unit kuota, TERLEPAS dari sukses/gagal (Google
    // tetap membebankan biaya untuk request yang diproses). Pemanggil (search.js)
    // bertanggung jawab mencatat ini ke quota tracker SEGERA setelah fungsi ini
    // selesai, sukses atau tidak.
    if(data.error){
      const err = new Error(data.error.message || 'YouTube API error');
      err.httpStatus = res.status;
      err.reason = data.error.errors?.[0]?.reason || '';
      err.quotaCost = 100;
      throw err;
    }

    const rawResults = (data.items || []).map(item => {
      const channelTitle = item.snippet.channelTitle;
      // Channel "Nama Artis - Topic" = upload audio resmi otomatis dari label rekaman
      // lewat YouTube Music (thumbnail statis, bukan video klip) — inilah katalog
      // utama yang sebenarnya dipakai YouTube Music sendiri.
      const isOfficialAudio = /- Topic$/.test(channelTitle);
      return {
        id: 'yt-' + item.id.videoId, ytId: item.id.videoId, source: 'youtube',
        title: decodeHtmlEntities(item.snippet.title),
        channel: channelTitle.replace(/ - Topic$/, ''),
        thumb: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || null,
        isOfficialAudio
      };
    });

    return {
      results: rawResults, // MENTAH — filter/sortir "Audio Only" tetap tanggung jawab client (murni kosmetik tampilan, lihat app-api.js)
      nextPageToken: data.nextPageToken || null,
      hasMore: !!data.nextPageToken,
      quotaCost: 100
    };
  }

  async getTrack(videoId){
    if(!this.apiKey) return null;
    const params = new URLSearchParams({ part: 'snippet,contentDetails', id: videoId, key: this.apiKey });
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params.toString()}`);
    const data = await res.json();
    if(data.error || !data.items?.length) return null;
    const item = data.items[0];
    return {
      id: 'yt-' + item.id, ytId: item.id, source: 'youtube',
      title: decodeHtmlEntities(item.snippet.title),
      channel: item.snippet.channelTitle.replace(/ - Topic$/, ''),
      thumb: item.snippet.thumbnails?.medium?.url || null,
      quotaCost: 1 // videos.list jauh lebih murah (1 unit) dibanding search.list (100 unit) — dipakai bila hanya butuh 1 track spesifik, bukan pencarian
    };
  }
}

// Server-side (Node) tidak punya elemen <textarea> DOM seperti versi frontend lama
// (app-api.js `decodeHtml`) — ganti dengan decoding manual untuk entitas HTML umum
// yang muncul di judul video YouTube (&amp; &#39; &quot; dst).
function decodeHtmlEntities(str){
  if(!str) return str;
  const entities = { '&amp;': '&', '&#39;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#x27;': "'" };
  return str.replace(/&amp;|&#39;|&quot;|&lt;|&gt;|&#x27;/g, m => entities[m]);
}
