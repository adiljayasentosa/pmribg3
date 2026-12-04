/* =========================================================
   API AKSI PENDAFTARAN: approve / reject
   Hanya admin, ketua, wakil, sekretaris.
   ========================================================= */
function json(res, status, payload) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}
function serviceAccount() {
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY tidak valid.'); }
}
function clean(v, max = 200) { return String(v ?? '').trim().slice(0, max); }

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method tidak diizinkan.' });
  try {
    const { initializeApp, cert, getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const { getFirestore, FieldValue } = require('firebase-admin/firestore');
    if (!getApps().length) {
      const sa = serviceAccount();
      if (!sa) return json(res, 500, { error: 'Backend Firebase belum dikonfigurasi.' });
      initializeApp({ credential: cert(sa) });
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { idToken, pendaftaranId, action } = body;
    if (!idToken || !pendaftaranId || !['approve', 'reject'].includes(action)) return json(res, 400, { error: 'Data aksi tidak lengkap.' });

    const auth = getAuth();
    const decoded = await auth.verifyIdToken(idToken, true);
    const db = getFirestore();
    const adminDoc = await db.collection('users').doc(decoded.uid).get();
    const role = adminDoc.exists ? adminDoc.data().role : null;
    if (!['admin', 'pembina', 'pengurus'].includes(role)) return json(res, 403, { error: 'Tidak berwenang memproses pendaftaran.' });

    const ref = db.collection('pendaftaran').doc(String(pendaftaranId));
    const snap = await ref.get();
    if (!snap.exists) return json(res, 404, { error: 'Pendaftaran tidak ditemukan.' });
    const p = snap.data() || {};
    if (p.status !== 'pending') return json(res, 409, { error: 'Pendaftaran ini sudah diproses.' });

    if (action === 'reject') {
      await db.runTransaction(async tx => {
        const latest = await tx.get(ref);
        if (!latest.exists) throw Object.assign(new Error('Pendaftaran tidak ditemukan.'), { code: 'REG_NOT_FOUND' });
        if (String((latest.data() || {}).status || '') !== 'pending') {
          throw Object.assign(new Error('Pendaftaran ini sudah diproses.'), { code: 'REG_ALREADY_PROCESSED' });
        }
        tx.update(ref, { status: 'rejected', diprosesOleh: decoded.uid, diprosesPada: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      });
      return json(res, 200, { ok: true, status: 'rejected' });
    }

    // Nomor Induk dibuat otomatis dari prefix tetap + tanggal lahir (DDMMYY) + urutan 3 digit.
    // Format: 270124 + DDMMYY + NNN. Contoh: 270124280610001.
    const tanggalLahir = clean(p.tanggalLahir, 20);
    const matchTanggal = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggalLahir);
    if (!matchTanggal) return json(res, 400, { error: 'Tanggal lahir pendaftaran tidak valid untuk pembentukan Nomor Induk.' });
    const [, tahun, bulan, hari] = matchTanggal;
    const kodeTanggalLahir = `${hari}${bulan}${tahun.slice(-2)}`;
    // Gunakan counter baru agar reset urutan tidak mewarisi counter lama.
    // Counter ini dimulai dari 0, sehingga anggota pertama mendapat 001.
    const counterRef = db.collection('system_counters').doc('nomor_induk_anggota_reset_001');
    const anggotaRef = db.collection('anggota').doc();
    const authUid = String(p.authUid || '').trim();
    // Token KTA dibuat saat approval agar anggota langsung memiliki KTA digital.
    // 24 random bytes menghasilkan token base64url yang kompatibel dengan /api/kta-public.
    const ktaToken = authUid ? require('crypto').randomBytes(24).toString('base64url') : '';
    const ktaRef = db.collection('kta').doc(anggotaRef.id);
    let nomorInduk = '';

    await db.runTransaction(async tx => {
      const counterSnap = await tx.get(counterRef);
      let nextNumber = counterSnap.exists ? Number(counterSnap.data().lastNumber || 0) + 1 : 1;

      if (!Number.isInteger(nextNumber) || nextNumber < 1) nextNumber = 1;
      if (nextNumber > 999) throw new Error('Nomor urut anggota sudah mencapai batas 999.');

      // Jika nomor hasil reset ternyata sudah pernah dipakai, lanjutkan ke nomor
      // kosong berikutnya agar data lama tidak tertimpa.
      while (nextNumber <= 999) {
        const nomorUrut = String(nextNumber).padStart(3, '0');
        const kandidat = `270124${kodeTanggalLahir}${nomorUrut}`;
        const existingNi = await tx.get(
          db.collection('anggota').where('nomorInduk', '==', kandidat).limit(1)
        );
        if (existingNi.empty) {
          nomorInduk = kandidat;
          break;
        }
        nextNumber += 1;
      }

      if (!nomorInduk) throw new Error('Nomor urut anggota sudah mencapai batas 999.');
      tx.set(counterRef, { lastNumber: nextNumber, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    /* Data operasional yang aman untuk collection anggota tetap minimal.
       Data pribadi pendaftaran disimpan terpisah agar tidak ikut terbaca
       oleh seluruh akun login yang memang membutuhkan daftar anggota. */
    const anggotaData = {
      nama: p.nama || '', nomorInduk, kelas: p.kelas || '', jurusan: p.jurusan || '', divisi: p.divisi || 'Pertolongan Pertama',
      foto: p.fotoDrive || '', jabatan: 'Anggota', statusKeanggotaan: 'Aktif', statusAkun: 'active', sumberData: 'registration',
      ...(authUid ? { authUid, ktaToken } : {}),
      bergabung: new Date().toISOString().slice(0, 10),
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    };
    const anggotaPrivateData = {
      anggotaId: anggotaRef.id,
      nik: p.nik || '', tempatLahir: p.tempatLahir || '', tanggalLahir: p.tanggalLahir || '',
      agama: p.agama || '', jenisKelamin: p.jenisKelamin || '', noHandphone: p.noHandphone || '',
      golonganDarah: p.golonganDarah || '', provinsi: p.provinsi || '', kabKota: p.kabKota || '',
      kecamatan: p.kecamatan || '', desaKelurahan: p.desaKelurahan || '', alamat: p.alamat || '',
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    };
    await db.runTransaction(async tx => {
      // Pemeriksaan status dilakukan DI DALAM transaksi akhir. Jika dua pengurus
      // menekan Setujui hampir bersamaan, transaksi kedua akan membaca status
      // terbaru setelah retry dan berhenti sebelum membuat anggota duplikat.
      const latest = await tx.get(ref);
      if (!latest.exists) throw Object.assign(new Error('Pendaftaran tidak ditemukan.'), { code: 'REG_NOT_FOUND' });
      if (String((latest.data() || {}).status || '') !== 'pending') {
        throw Object.assign(new Error('Pendaftaran ini sudah diproses.'), { code: 'REG_ALREADY_PROCESSED' });
      }
      tx.set(anggotaRef, anggotaData);
      tx.set(db.collection('anggota_private').doc(anggotaRef.id), anggotaPrivateData);
      if (authUid) {
        tx.set(ktaRef, {
          anggotaId: anggotaRef.id,
          authUid,
          ktaToken,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      }
      tx.update(ref, { status: 'approved', anggotaId: anggotaRef.id, nomorInduk, diprosesOleh: decoded.uid, diprosesPada: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      if (authUid) {
        tx.set(db.collection('users').doc(authUid), {
          username: String(p.username || '').trim().toLowerCase(),
          nama: String(p.nama || '').trim(),
          email: String(p.email || '').trim().toLowerCase(),
          role: 'anggota', status: 'active', registrationStatus: 'approved', anggotaId: anggotaRef.id,
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    });
    return json(res, 200, { ok: true, status: 'approved', anggotaId: anggotaRef.id, nomorInduk, ktaCreated: Boolean(authUid) });
  } catch (e) {
    console.error('[api/pendaftaran-action]', e);
    const known = {
      'auth/id-token-expired': 'Sesi admin sudah kedaluwarsa. Silakan login ulang.',
      'auth/id-token-revoked': 'Sesi admin sudah dicabut. Silakan login ulang.',
      'auth/invalid-id-token': 'Token admin tidak valid. Silakan login ulang.'
    };
    if (e?.code === 'REG_ALREADY_PROCESSED') return json(res, 409, { error: e.message });
    if (e?.code === 'REG_NOT_FOUND') return json(res, 404, { error: e.message });
    return json(res, 500, { error: known[e.code] || e.message || 'Gagal memproses pendaftaran.' });
  }
};
