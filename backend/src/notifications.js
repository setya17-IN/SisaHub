'use strict';

/**
 * Tulis notifikasi untuk pengguna (dipakai alur permintaan, ulasan, dsb.).
 * `client` boleh berupa objek pool (memiliki .query) atau client transaksi.
 */
async function notify(client, { userId, type, title, body = null, link = null }) {
  await client.query(
    `INSERT INTO notifications (user_id, type, title, body, link)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, type, title, body, link]
  );
}

module.exports = { notify };
