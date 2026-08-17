/* ================================================================
   MusicProvider — abstraction layer / "interface" yang harus diikuti
   semua provider musik (YouTube, Jamendo, dan provider lain di masa
   depan misalnya SoundCloud/Deezer). JavaScript tidak punya interface
   sungguhan, jadi ini base class yang melempar error kalau method-nya
   tidak di-override — memaksa provider baru mengimplementasikan
   kontrak yang sama, supaya search.js (gateway) tidak perlu tahu
   detail provider mana pun secara spesifik.

   KONTRAK BALIKAN (supaya seragam lintas provider):
   search()   -> { results: Track[], nextPageToken, hasMore, raw? }
   getTrack() -> Track | null
   Track shape minimal: { id, source, title, channel/artist, thumb }
   ================================================================ */
export class MusicProvider {
  /** Nama provider, dipakai untuk logging & cache key. Harus di-override. */
  get name(){ throw new Error('MusicProvider.name harus di-override oleh subclass'); }

  /**
   * @param {string} query - query pencarian, SUDAH dinormalisasi pemanggil
   * @param {{duration?: string, tags?: string, pageToken?: string|number}} options
   * @returns {Promise<{results: object[], nextPageToken: string|number|null, hasMore: boolean}>}
   */
  async search(_query, _options){
    throw new Error(`${this.name}: search() belum diimplementasikan`);
  }

  /**
   * @param {string} _id
   * @returns {Promise<object|null>}
   */
  async getTrack(_id){
    throw new Error(`${this.name}: getTrack() belum diimplementasikan`);
  }

  /** Provider yang tidak punya konsep artis/album/playlist boleh biarkan ini undefined-return */
  async getArtist(_id){ return null; }
  async getAlbum(_id){ return null; }
  async getPlaylist(_id){ return null; }
}
