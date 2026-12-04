function json(res, status, payload) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}

function getServiceAccount() {
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); }
  catch (_) { throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY tidak valid.'); }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method tidak diizinkan.' });

  try {
    const { initializeApp, cert, getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const { getFirestore, FieldValue } = require('firebase-admin/firestore');
    const { randomBytes } = require('crypto');

    if (!getApps().length) {
      const serviceAccount = getServiceAccount();
      if (!serviceAccount) return json(res, 500, { error: 'Backend Firebase belum dikonfigurasi.' });
      initializeApp({ credential: cert(serviceAccount) });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const idToken = String(body.idToken || '').trim();
    const targetToken = String(body.targetToken || '').trim();
    const action = String(body.action || 'session').trim();
    if (!idToken) return json(res, 400, { error: 'Token login wajib diisi.' });

    const auth = getAuth();
    const decoded = await auth.verifyIdToken(idToken, true);
    const db = getFirestore();

    const userRef = db.collection('users').doc(decoded.uid);
    const userSnap = await userRef.get();
    if (!userSnap.exists) return json(res, 403, { error: 'Profil akun anggota belum terhubung. Hubungi pengurus.' });

    const user = userSnap.data() || {};
    if (user.role !== 'anggota') return json(res, 403, { error: 'Akun ini bukan akun anggota.' });

    let anggotaId = String(user.anggotaId || '').trim();
    let anggotaSnap = anggotaId ? await db.collection('anggota').doc(anggotaId).get() : null;

    // Repair only a strong, unambiguous binding: anggota.authUid == authenticated UID.
    // This handles older accounts whose users/{uid}.anggotaId was missing/stale.
    if (!anggotaSnap || !anggotaSnap.exists || String((anggotaSnap.data() || {}).authUid || '') !== decoded.uid) {
      const q = await db.collection('anggota').where('authUid', '==', decoded.uid).limit(2).get();
      if (q.size === 1) {
        anggotaSnap = q.docs[0];
        anggotaId = q.docs[0].id;
        await userRef.set({
          anggotaId,
          username: String((anggotaSnap.data() || {}).nomorInduk || user.username || ''),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    }

    if (!anggotaSnap || !anggotaSnap.exists || !anggotaId) {
      return json(res, 403, { error: 'Akun berhasil login, tetapi hubungan akun dengan data anggota belum ditemukan. Hubungi pengurus untuk sinkronisasi akun KTA.' });
    }

    let a = anggotaSnap.data() || {};
    // Profil users/{uid}.anggotaId adalah binding server-side yang tepercaya.
    // Jika dokumen anggota lama belum memiliki authUid, pulihkan hanya ketika
    // ID anggota pada profil cocok persis dan field authUid masih kosong.
    if (!String(a.authUid || '') && String(user.anggotaId || '') === anggotaId) {
      await db.collection('anggota').doc(anggotaId).set({ authUid: decoded.uid, statusAkun: 'active', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      a = { ...a, authUid: decoded.uid };
    }
    if (String(a.authUid || '') !== decoded.uid) {
      return json(res, 403, { error: 'Akun belum terhubung ke data anggota yang valid. Hubungi pengurus.' });
    }
    if (a.statusKeanggotaan === 'Tidak Aktif') return json(res, 403, { error: 'KTA ini tidak aktif.' });

    // Reuse this existing endpoint for member photo updates to stay within Vercel's function limit.
    if (action === 'update-photo') {
      const foto = String(body.foto || '').trim();
      if (foto && (foto.length > 1000 || !/^https:\/\/(?:drive\.google\.com|docs\.google\.com)\//i.test(foto))) {
        return json(res, 400, { error: 'Masukkan link Google Drive yang valid atau kosongkan kolom.' });
      }
      await db.collection('anggota').doc(anggotaId).update({ foto, updatedAt: FieldValue.serverTimestamp() });
      return json(res, 200, { ok: true, foto });
    }
    if (action !== 'session') return json(res, 400, { error: 'Aksi tidak dikenali.' });

    const ktaRef = db.collection('kta').doc(anggotaId);
    let ktaSnap = await ktaRef.get();
    let kta = ktaSnap.exists ? (ktaSnap.data() || {}) : {};

    // Akun anggota yang sudah terverifikasi boleh memulihkan KTA miliknya.
    // Binding didasarkan pada users/{uid}.anggotaId + anggota.authUid, bukan
    // pada ID anggota yang dikirim browser.
    if (String(kta.authUid || '') && String(kta.authUid) !== decoded.uid) {
      return json(res, 403, { error: 'Data KTA terhubung ke akun lain. Hubungi pengurus.' });
    }
    let ktaToken = String(kta.ktaToken || a.ktaToken || '').trim();
    if (!ktaSnap.exists || String(kta.authUid || '') !== decoded.uid || !String(kta.ktaToken || '').trim() || !String(a.ktaToken || '').trim()) {
      await db.runTransaction(async tx => {
        const latestKtaSnap = await tx.get(ktaRef);
        const latestKta = latestKtaSnap.exists ? (latestKtaSnap.data() || {}) : {};
        if (String(latestKta.authUid || '') && String(latestKta.authUid) !== decoded.uid) {
          throw Object.assign(new Error('Data KTA terhubung ke akun lain. Hubungi pengurus.'), { code: 'KTA_OWNED_BY_OTHER' });
        }
        ktaToken = String(latestKta.ktaToken || a.ktaToken || '').trim()
          || randomBytes(24).toString('base64url');
        tx.set(ktaRef, {
          anggotaId,
          authUid: decoded.uid,
          ktaToken,
          ...(!latestKtaSnap.exists ? { createdAt: FieldValue.serverTimestamp() } : {}),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        tx.set(db.collection('anggota').doc(anggotaId), {
          authUid: decoded.uid,
          ktaToken,
          statusAkun: 'active',
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      });
      a = { ...a, authUid: decoded.uid, ktaToken };
      kta = { ...kta, anggotaId, authUid: decoded.uid, ktaToken };
    }

    ktaToken = String(kta.ktaToken || '').trim();
    if (!ktaToken) return json(res, 403, { error: 'KTA belum memiliki token. Hubungi pengurus.' });
    if (targetToken && targetToken !== ktaToken) return json(res, 403, { error: 'QR KTA ini bukan milik akun yang sedang login.' });

    return json(res, 200, {
      ok: true,
      member: {
        id: anggotaId,
        nama: a.nama || 'Anggota PMR',
        nomorInduk: a.nomorInduk || '',
        kelas: a.kelas || '',
        jabatan: a.jabatan || 'Anggota',
        divisi: a.divisi || '',
        foto: a.foto || '',
        statusKeanggotaan: a.statusKeanggotaan || 'Aktif'
      },
      kta: { anggotaId, ktaToken }
    });
  } catch (e) {
    console.error('[api/kta-member-session]', e);
    const code = e && e.code;
    const known = {
      'auth/id-token-expired': 'Sesi login sudah kedaluwarsa. Silakan login lagi.',
      'auth/id-token-revoked': 'Sesi login sudah dicabut. Silakan login lagi.',
      'auth/invalid-id-token': 'Token login tidak valid. Silakan login lagi.',
      'permission-denied': 'Backend tidak memiliki izin mengakses data KTA.',
      'KTA_OWNED_BY_OTHER': 'Data KTA terhubung ke akun lain. Hubungi pengurus.'
    };
    return json(res, code === 'auth/id-token-expired' || code === 'auth/id-token-revoked' || code === 'auth/invalid-id-token' ? 401 : 500,
      { error: known[code] || e.message || 'Gagal memuat KTA anggota.' });
  }
};
