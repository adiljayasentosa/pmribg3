/* =========================================================
   DASHBOARD.JS — v4 Bootstrap (Fase 3 — modularisasi)
   =========================================================
   File ini KHUSUS bertugas sebagai bootstrap:
   - initAuth()               → verifikasi sesi login
   - DB.init()                → muat data awal ke AppState
   - DB.initListeners()       → aktifkan realtime listener Firestore
   - render halaman aktif     → via objek PAGES
   - router menu (sidebar)    → navigateTo()

   Seluruh render function dan event handler per halaman sudah
   dipindahkan ke js/admin/*.js + js/member/*.js + js/pembina/*.js. Helper lintas halaman (pasangSearch,
   statCard, _jalankanSimpan) dipindahkan ke js/core/state.js.

   TIDAK ADA perubahan logika dari versi sebelumnya — murni
   pemindahan lokasi kode. Perilaku aplikasi identik.
   ========================================================= */

/* ─────────────────────────────────────────────────────────
   INIT — Firebase Auth check, muat data, pasang listener
───────────────────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {

  /* Tampilan loading awal saat Firebase memverifikasi token */
  _setLoadingState(true);

  initAuth(
    async (user) => {
      let bootstrapStage = "Persiapan dashboard";
      try {
        /* Muat data ke AppState. Tangani kegagalan agar skeleton tidak
           tertinggal selamanya jika bootstrap Firestore gagal. */
        bootstrapStage = "DB.init() — memuat data awal";
        console.info("[PMR][Dashboard] Mulai:", bootstrapStage);
        await _dbWithTimeout(DB.init(), 20000, "Pemuatan data dashboard terlalu lama. Periksa koneksi atau akses Firebase.");
        console.info("[PMR][Dashboard] Selesai: DB.init()");

        /* Pasang handler re-render ke AppState listener */
        setReRenderHandler(() => {
          let halaman = location.hash.replace("#","") || (user.role === "pembina" ? "pembina" : "beranda");
          if (user.role === "anggota" && halaman !== "anggota") halaman = "anggota";

          if (PAGES[halaman]) {
            document.getElementById("content-area").innerHTML = "";
            PAGES[halaman].render(document.getElementById("content-area"), user);
          }
        });

        /* Aktifkan real-time listener (Firestore) */
        bootstrapStage = "DB.initListeners() — memasang listener Firestore";
        console.info("[PMR][Dashboard] Mulai:", bootstrapStage);
        await DB.initListeners();
        console.info("[PMR][Dashboard] Selesai: DB.initListeners()");

        /* Mulai dashboard */
        bootstrapStage = "_initDashboard() — merender dashboard";
        console.info("[PMR][Dashboard] Mulai:", bootstrapStage);
        _initDashboard(user);
        console.info("[PMR][Dashboard] Selesai: _initDashboard()");
      } catch (e) {
        console.error("[PMR] Dashboard gagal dimuat pada tahap:", bootstrapStage, e);
        try { DB.stopListeners(); } catch (_) {}
        const area = document.getElementById("content-area");
        if (area) {
          area.innerHTML = `
            <section class="card" style="max-width:640px;margin:32px auto;padding:24px">
              <h2>Dashboard belum dapat dimuat</h2>
              <p>Login berhasil, tetapi proses dashboard gagal pada salah satu tahap inisialisasi.</p>
              <p style="margin:12px 0 4px"><strong>Tahap:</strong> <span id="dashboard-error-stage"></span></p>
              <p style="margin:4px 0 16px"><strong>Pesan:</strong> <span id="dashboard-error-message"></span></p>
              <button class="btn btn-primary" id="btn-retry-dashboard" type="button">Coba lagi</button>
            </section>`;
          const stageEl = document.getElementById("dashboard-error-stage");
          const messageEl = document.getElementById("dashboard-error-message");
          if (stageEl) stageEl.textContent = bootstrapStage;
          if (messageEl) messageEl.textContent = e?.message || "Kesalahan tidak diketahui. Periksa console browser.";
          document.getElementById("btn-retry-dashboard")?.addEventListener("click", () => location.reload());
        }
      } finally {
        _setLoadingState(false);
      }
    },
    () => { window.location.href = "login.html"; }
  );
});

function _setLoadingState(loading) {
  const el = document.getElementById("content-area");
  if (!el) return;
  if (loading) {
    /* [F5.1 — UI Polish] Sebelumnya spinner (ikon berputar). Diganti
       skeleton shimmer sesuai spek F5.1 ("tanpa spinner"). Ini SATU-
       SATUNYA jeda loading async yang nyata di app (menunggu auth +
       DB.init() sebelum halaman pertama dirender) — begitu selesai,
       _initDashboard() → navigateTo() menimpa isi ini dengan halaman
       sungguhan lewat alur yang SAMA PERSIS seperti sebelumnya.
       Bentuk skeleton dipilih berdasar location.hash — cara baca yang
       SAMA dengan yang dipakai navigateTo() untuk `initPage` — supaya
       bentuknya mendekati halaman yang akan benar-benar muncul. */
    const halamanTujuan = location.hash.replace("#", "") || "beranda";
    el.innerHTML = skeletonUntukHalaman(halamanTujuan);
  }
}

/* ─────────────────────────────────────────────────────────
   PAGES — Registry router. render() masing-masing entry
   didefinisikan di js/admin/*.js + js/member/*.js + js/pembina/*.js (dimuat sebelum file ini).
───────────────────────────────────────────────────────── */
async function renderPersetujuanAnggota(el, user) {
  const allowed = hasManagementAccess(user);
  if (!allowed) { el.innerHTML = `<div class="empty-state"><p>Akses hanya untuk pengurus yang berwenang.</p></div>`; return; }

  let pending = [];
  // Cache detail hanya selama halaman persetujuan ini aktif. Tidak mengubah
  // Firestore dan akan hilang ketika halaman dirender ulang/navigasi.
  const detailCache = new Map();
  if (FIREBASE_ENABLED && user.role !== "demo") {
    try {
      const current = firebase.auth().currentUser;
      if (!current) throw new Error("Sesi login tidak ditemukan.");
      const token = await current.getIdToken();
      const resp = await fetch("/api/pendaftaran", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const raw = await resp.text();
      let data = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { throw new Error("Server mengembalikan respons tidak valid."); }
      if (!resp.ok) throw new Error(data.error || `Gagal memuat pendaftaran (${resp.status}).`);
      pending = Array.isArray(data.data) ? data.data : [];
    } catch (e) {
      console.error("[PMR] Gagal memuat pendaftaran:", e);
      el.innerHTML = `<div class="page-head"><div><h1>Persetujuan Anggota PMR</h1><p class="page-sub">Kelola pendaftaran yang menunggu aktivasi.</p></div></div><div class="alert alert-danger" style="display:flex">Gagal memuat pendaftaran: ${escapeHtmlKta(e.message || "gagal mengambil data")}</div>`;
      return;
    }
  }

  const formatCreated = v => {
    try { const d = v?.toDate ? v.toDate() : new Date(v); return isNaN(d) ? "—" : d.toLocaleDateString("id-ID", {day:"2-digit",month:"short",year:"numeric"}); } catch { return "—"; }
  };
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Persetujuan Anggota PMR</h1><p class="page-sub">Kelola pendaftaran yang menunggu aktivasi.</p></div>
      <div class="badge badge-warning">${pending.length} menunggu</div>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Nama</th><th>NIK</th><th>Kelas</th><th>Divisi</th><th>Tanggal</th><th>Aksi</th></tr></thead>
          <tbody>${pending.length ? pending.map(a=>`<tr>
            <td><strong>${escapeHtmlKta(a.nama||"—")}</strong></td>
            <td>${escapeHtmlKta(a.nik||"—")}</td>
            <td>${escapeHtmlKta(a.kelas||"—")}</td>
            <td>${escapeHtmlKta(a.divisi||"—")}</td>
            <td>${formatCreated(a.createdAt)}</td>
            <td><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-outline btn-sm" data-registration-detail="${a.id}">Detail</button><button class="btn btn-primary btn-sm" data-registration-approve="${a.id}">Setujui</button><button class="btn btn-ghost btn-sm" data-registration-reject="${a.id}">Tolak</button></div></td>
          </tr>`).join("") : `<tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:24px">Tidak ada pendaftaran yang menunggu.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;

  const findPending = id => pending.find(x => x.id === id);
  const detailHtml = a => {
    const alamat = [a.alamat,a.desaKelurahan,a.kecamatan,a.kabKota,a.provinsi].filter(Boolean).join(", ");
    return `<div class="registration-admin-detail">
      <div class="detail-hero"><div class="avatar">${getInisial(a.nama||"?")}</div><div><div class="detail-nama">${escapeHtmlKta(a.nama||"—")}</div><div class="detail-kelas">${escapeHtmlKta(a.kelas||"—")} · ${escapeHtmlKta(a.divisi||"—")}</div></div></div>
      
      <div class="detail-info-grid" style="margin-top:0">
        <div class="detail-info-item"><div class="lbl">NIK</div><div class="val">${escapeHtmlKta(a.nik||"—")}</div></div>
        <div class="detail-info-item"><div class="lbl">Nomor Induk PMR</div><div class="val">${escapeHtmlKta(a.nomorInduk||"Belum ditentukan")}</div></div>
        <div class="detail-info-item"><div class="lbl">Tempat, Tgl Lahir</div><div class="val">${escapeHtmlKta([a.tempatLahir,a.tanggalLahir].filter(Boolean).join(", ")||"—")}</div></div>
        <div class="detail-info-item"><div class="lbl">Agama</div><div class="val">${escapeHtmlKta(a.agama||"—")}</div></div>
        <div class="detail-info-item"><div class="lbl">Jenis Kelamin</div><div class="val">${escapeHtmlKta(a.jenisKelamin||"—")}</div></div>
        <div class="detail-info-item"><div class="lbl">No Handphone</div><div class="val">${escapeHtmlKta(a.noHandphone||"—")}</div></div>
        <div class="detail-info-item"><div class="lbl">Golongan Darah</div><div class="val">${escapeHtmlKta(a.golonganDarah||"—")}</div></div>
        <div class="detail-info-item" style="grid-column:1/-1"><div class="lbl">Alamat</div><div class="val">${escapeHtmlKta(alamat||"—")}</div></div>
      </div>
      <div style="margin-top:14px;color:var(--ink-soft);font-size:.78rem">Data pendaftaran telah dikirim oleh calon anggota melalui akun pribadinya.</div>
    </div>`;
  };

  async function bukaDetailPendaftaran(id) {
    if (!FIREBASE_ENABLED || !id) return;
    Modal.buka({judul:"Detail Pendaftaran", ukuran:"modal-lg", konten:`<div style="padding:28px;text-align:center;color:var(--ink-soft)">Memuat detail pendaftaran…</div>`, aksi:[{label:"Tutup",kelas:"btn-primary",id:"reg-detail-close",onClick:()=>Modal.tutup()}]});
    try {
      const cached = detailCache.get(id);
      if (cached) {
        Modal.buka({judul:"Detail Pendaftaran", ukuran:"modal-lg", konten:detailHtml(cached), aksi:[{label:"Tutup",kelas:"btn-primary",id:"reg-detail-close",onClick:()=>Modal.tutup()}]});
        return;
      }
      const current = firebase.auth().currentUser;
      if (!current) throw new Error("Sesi login tidak ditemukan.");
      const token = await current.getIdToken();
      const resp = await fetch(`/api/pendaftaran?id=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store"
      });
      const raw = await resp.text();
      let data = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { throw new Error("Server mengembalikan respons tidak valid."); }
      if (!resp.ok) throw new Error(data.error || `Gagal memuat detail (${resp.status}).`);
      const a = data.data;
      if (!a) throw new Error("Detail pendaftaran tidak ditemukan.");
      detailCache.set(id, a);
      Modal.buka({judul:"Detail Pendaftaran", ukuran:"modal-lg", konten:detailHtml(a), aksi:[{label:"Tutup",kelas:"btn-primary",id:"reg-detail-close",onClick:()=>Modal.tutup()}]});
    } catch (e) {
      Modal.buka({judul:"Detail Pendaftaran", ukuran:"modal-lg", konten:`<div class="alert alert-danger" style="display:flex">Gagal memuat detail: ${escapeHtmlKta(e.message || "gagal mengambil data")}</div>`, aksi:[{label:"Tutup",kelas:"btn-primary",id:"reg-detail-close",onClick:()=>Modal.tutup()}]});
    }
  }

  el.querySelectorAll("[data-registration-detail]").forEach(btn => btn.addEventListener("click", () => {
    bukaDetailPendaftaran(btn.dataset.registrationDetail);
  }));

  async function processRegistration(a, action) {
    if (!a || !FIREBASE_ENABLED) return;
    if (action === "approve") {
      const birth = String(a.tanggalLahir || "");
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth);
      const kodeTanggal = m ? `${m[3]}${m[2]}${m[1].slice(-2)}` : "tanggal lahir";
      Modal.buka({judul:"Setujui Pendaftaran", konten:`<p>Data <strong>${escapeHtmlKta(a.nama)}</strong> (${escapeHtmlKta(a.kelas || "—")}) sudah lengkap.</p><div class="kta-credential-warning"><strong>NIN akan dibuat otomatis oleh sistem.</strong><br><span style="font-size:.86rem;color:var(--ink-soft)">NIN menggunakan awalan <strong>270124</strong> dan nomor urut dimulai dari <strong>001</strong>.</span></div><p style="color:var(--ink-soft);font-size:.84rem">Setelah disetujui, sistem akan menampilkan NIN untuk anggota ini.</p>`, aksi:[{label:"Batal",kelas:"btn-ghost",id:"approve-cancel",onClick:()=>Modal.tutup()},{label:"Setujui",kelas:"btn-primary",id:"approve-confirm",onClick:async()=>{Modal.tutup(); await sendAction(a,"approve");}}]});
      return;
    }
    await sendAction(a, action);
  }

  async function sendAction(a, action, nomorInduk) {
    try {
      const userFirebase = firebase.auth().currentUser;
      if (!userFirebase) throw new Error("Sesi login tidak ditemukan.");
      const token = await userFirebase.getIdToken();
      const resp = await fetch("/api/pendaftaran-action", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken:token,pendaftaranId:a.id,action})});
      const raw = await resp.text(); let data={}; try{data=raw?JSON.parse(raw):{}}catch{throw new Error("Server mengembalikan respons tidak valid.");}
      if(!resp.ok) throw new Error(data.error||`Aksi gagal (${resp.status}).`);
      logActivity("Persetujuan Anggota", `${action === "approve" ? "Setujui" : "Tolak"}: ${a.nama || a.id}`);
      if (action === "approve") {
        const nin = String(data.nomorInduk || "").trim();
        if (nin) {
          Modal.buka({judul:"NIN Anggota", konten:`<div style="padding:8px 0 4px"><p style="font-size:1rem;margin:0 0 10px">NINnya adalah <strong style="font-size:1.08rem;letter-spacing:.04em">${escapeHtmlKta(nin)}</strong> untuk <strong>${escapeHtmlKta(a.nama)}</strong> dan <strong>${escapeHtmlKta(a.kelas || "—")}</strong>.</p><p style="color:var(--ink-soft);font-size:.84rem;margin:0">NIN telah dibuat otomatis dan disimpan pada data anggota.</p></div>`, aksi:[{label:"Selesai",kelas:"btn-primary",id:"nin-success-close",onClick:()=>Modal.tutup()}]});
        } else {
          tampilToast("Pendaftaran disetujui dan data anggota dibuat.", "success");
        }
      } else {
        tampilToast("Pendaftaran ditolak.", "default");
      }
      await renderPersetujuanAnggota(el,user);
    } catch(e) { tampilToast(e.message||"Gagal memproses pendaftaran.","error"); }
  }

  el.querySelectorAll("[data-registration-approve]").forEach(btn => btn.addEventListener("click", () => processRegistration(findPending(btn.dataset.registrationApprove), "approve")));
  el.querySelectorAll("[data-registration-reject]").forEach(btn => btn.addEventListener("click", () => {
    const a = findPending(btn.dataset.registrationReject); if(!a) return;
    Modal.konfirmasi(`Tolak pendaftaran <strong>${escapeHtmlKta(a.nama)}</strong>?`, () => processRegistration(a,"reject"));
  }));
}

// Cache KTA in-memory singkat untuk mencegah pembacaan Firestore berulang
// saat halaman KTA dirender ulang. Cache tidak persisten dan tidak mengubah data.
const _ktaReadCache = new Map();
const _KTA_CACHE_TTL_MS = 30_000;

async function renderKta(el, user) {
  const allowed = hasManagementAccess(user);
  if (!allowed) { el.innerHTML = `<div class="empty-state"><p>Akses hanya untuk pengurus yang berwenang.</p></div>`; return; }

  if (FIREBASE_ENABLED && user.role !== "demo") {
    try {
      const fdb = firebase.firestore();
      // Anggota nonaktif tidak ditampilkan pada halaman KTA, jadi tidak perlu
      // membaca dokumen KTA mereka. Baca hanya anggota aktif dan gunakan cache TTL.
      const activeIds = AppState.anggota
        .filter(a => String(a.statusKeanggotaan || a.status || "Aktif").trim().toLowerCase() === "aktif")
        .map(a => String(a.id));
      const now = Date.now();
      const idsToFetch = activeIds.filter(id => {
        const cached = _ktaReadCache.get(id);
        return !cached || (now - cached.at) >= _KTA_CACHE_TTL_MS;
      });
      await Promise.all(idsToFetch.map(async id => {
        try {
          const snap = await fdb.collection("kta").doc(id).get();
          _ktaReadCache.set(id, { at: Date.now(), data: snap.exists ? snap.data() : null });
        } catch (e) {
          // Jangan cache kegagalan agar kunjungan berikutnya dapat mencoba lagi.
          console.warn(`[PMR] Gagal memuat KTA anggota ${id}:`, e);
        }
      }));
      AppState.anggota.forEach(a => {
        const cached = _ktaReadCache.get(String(a.id));
        if (cached && cached.data) Object.assign(a, cached.data);
      });
    } catch (e) {
      console.warn("[PMR] Gagal memuat data KTA:", e);
    }
  }

  // Status keanggotaan menentukan apakah anggota aktif.
  // statusAkun hanya menunjukkan apakah akun login Firebase sudah dibuat.
  // Anggota hasil approval pendaftaran memang bisa berstatus akun "pending"
  // tetapi tetap harus muncul di halaman KTA karena status keanggotaannya Aktif.
  const active = AppState.anggota
    .filter(a => String(a.statusKeanggotaan || a.status || "Aktif").trim().toLowerCase() === "aktif")
    .sort(compareAnggotaKelasNama);

  el.innerHTML = `
    <div class="page-head kta-head">
      <div><h1>KTA PMR</h1><p class="page-sub">Generate KTA dari data anggota aktif. Kelas, jabatan, divisi, dan foto dapat diperbarui dari data anggota tanpa membuat ulang QR.</p></div>
      <div class="kta-head-actions"><button class="btn btn-primary btn-sm" id="btn-kta-generate-all">⇩ Generate Semua</button></div>
    </div>
    <div class="card kta-info-card">
      <div class="kta-info-grid">
        <div><strong>${active.length}</strong><span>Anggota aktif</span></div>
        <div><strong>${active.filter(a=>a.authUid).length}</strong><span>Akun anggota</span></div>
        <div><strong>${active.filter(a=>a.authUid && a.ktaToken).length}</strong><span>KTA siap akses</span></div>
      </div>
    </div>
    <div class="card kta-list-card">
      <div class="table-toolbar"><div class="search-bar"><span class="search-icon">⌕</span><input id="search-kta" type="search" placeholder="Cari nama atau NI…"></div></div>
      <div class="table-wrap kta-table-wrap">
        <table class="data-table kta-table"><thead><tr><th>Nama</th><th>NI</th><th>Kelas</th><th>Jabatan</th><th>Akun</th><th>KTA</th><th>Aksi</th></tr></thead>
        <tbody id="kta-list-body"></tbody></table>
      </div>
    </div>`;

  const body = document.getElementById('kta-list-body');
  const qInput = document.getElementById('search-kta');

  function draw() {
    const q = (qInput?.value || '').trim().toLowerCase();
    const rows = active.filter(a => !q || [a.nama,a.nomorInduk,a.kelas,a.jabatan,a.divisi].some(v=>String(v||'').toLowerCase().includes(q)));
    body.innerHTML = rows.length ? rows.map(a=>`<tr>
      <td><div class="kta-name-cell"><div class="avatar" style="width:34px;height:34px;font-size:.72rem">${getInisial(a.nama)}</div><strong>${escapeHtmlKta(a.nama)}</strong></div></td>
      <td>${escapeHtmlKta(a.nomorInduk||'—')}</td><td>${escapeHtmlKta(a.kelas||'—')}</td><td>${escapeHtmlKta(a.jabatan||'Anggota')}</td>
      <td>${a.authUid ? '<span class="badge badge-success">Siap</span>' : '<span class="badge badge-gray">Belum</span>'}</td>
      <td>${a.ktaToken ? '<span class="badge badge-success">Siap</span>' : '<span class="badge badge-gray">Belum</span>'}</td>
      <td><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-outline btn-sm" data-kta-preview="${a.id}">Preview</button>${a.authUid ? `<button class="btn btn-primary btn-sm" data-kta-account="${a.id}">${a.ktaToken?'Kelola KTA':'Aktifkan KTA'}</button>` : '<span class="badge badge-gray">Akun belum terhubung</span>'}</div></td>
    </tr>`).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--ink-soft)">Tidak ada anggota yang cocok.</td></tr>';
  }
  draw();
  qInput?.addEventListener('input', draw);

  body.addEventListener('click', async e => {
    const preview = e.target.closest('[data-kta-preview]');
    const account = e.target.closest('[data-kta-account]');
    if (preview) await previewKta(active.find(a=>a.id===preview.dataset.ktaPreview));
    if (account) await kelolaAkunKta(active.find(a=>a.id===account.dataset.ktaAccount), user);
  });
  document.getElementById('btn-kta-generate-all')?.addEventListener('click', async()=>{
    const ready = active.filter(a => a.ktaToken);
    const skipped = active.filter(a => !a.ktaToken);
    if (!ready.length) return tampilToast('Belum ada verifikasi KTA yang aktif.', 'error');
    if (!window.JSZip) return tampilToast('Library ZIP belum termuat. Muat ulang halaman lalu coba lagi.', 'error');
    const zip = new JSZip();
    const status = Modal.buka({judul:'Generate Semua KTA', konten:`<p id="kta-batch-status">Menyiapkan ${ready.length} KTA…</p><div class="progress-bar" style="height:8px;background:#eee;border-radius:99px;overflow:hidden"><div id="kta-batch-progress" style="height:100%;width:0%;background:var(--primary);transition:width .2s"></div></div><p id="kta-batch-skip" style="font-size:.82rem;color:var(--ink-soft);margin-top:10px">${skipped.length ? skipped.length+' anggota dilewati karena akun/KTA belum siap.' : 'Semua anggota aktif siap.'}</p>`, aksi:[{label:'Batal',kelas:'btn-outline',id:'btn-kta-batch-cancel',onClick:()=>Modal.tutup()}]});
    try {
      for (let i=0;i<ready.length;i++) {
        const a=ready[i];
        const canvas=await buildKtaCanvas(a,`${location.origin}/k/${encodeURIComponent(a.ktaToken)}`);
        const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
        zip.file(`KTA-${safeFile(a.nomorInduk||a.nama)}-depan.png`,blob);
        const backCanvas=await buildKtaBackCanvas(a,`${location.origin}/k/${encodeURIComponent(a.ktaToken)}`);
        const back=await new Promise(r=>backCanvas.toBlob(r,'image/png'));
        zip.file(`KTA-${safeFile(a.nomorInduk||a.nama)}-belakang.png`,back);
        const pct=Math.round((i+1)/ready.length*100); const st=document.getElementById('kta-batch-status'); const pr=document.getElementById('kta-batch-progress'); if(st)st.textContent=`Memproses ${i+1}/${ready.length}: ${a.nama}`; if(pr)pr.style.width=pct+'%';
      }
      const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE'}); const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=`KTA-PMR-${new Date().toISOString().slice(0,10)}.zip`; link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),3000); Modal.tutup(); tampilToast(`ZIP KTA selesai: ${ready.length} anggota${skipped.length?' · '+skipped.length+' dilewati':''}.`,'success');
    } catch(err) { Modal.tutup(); tampilToast('Generate KTA gagal: '+err.message,'error'); }
  });
}

function escapeHtmlKta(v) {
  return String(v ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
}

async function kelolaAkunKta(a, adminUser) {
  if (!a) return;
  if (!a.authUid) return tampilToast('Anggota ini belum memiliki akun pribadi. KTA tidak lagi membuat akun.', 'error');

  if (a.ktaToken) {
    Modal.buka({
      judul:'Verifikasi KTA Aktif',
      konten:`<div style="padding:4px 0"><p><strong>${escapeHtmlKta(a.nama)}</strong> sudah memiliki verifikasi KTA aktif.</p><div class="kta-credential-warning"><strong>KTA tidak mengelola akun login.</strong><br>Akun dibuat sendiri oleh anggota saat pendaftaran. Halaman ini hanya mengaktifkan dan mengelola akses verifikasi KTA.</div><p style="color:var(--ink-soft);font-size:.82rem;margin:10px 0 0">Token verifikasi: <code style="word-break:break-all">${escapeHtmlKta(a.ktaToken)}</code></p></div>`,
      aksi:[{label:'Tutup',kelas:'btn-primary',id:'kta-close',onClick:()=>Modal.tutup()}]
    });
    return;
  }

  Modal.buka({
    judul:'Aktifkan Verifikasi KTA',
    konten:`<p>Aktifkan verifikasi KTA untuk <strong>${escapeHtmlKta(a.nama)}</strong>?</p><div class="kta-credential-warning">Akun anggota <strong>tidak dibuat di sini</strong>. Akun sudah dibuat oleh anggota saat pendaftaran. Sistem hanya akan membuat token verifikasi KTA.</div>`,
    aksi:[
      {label:'Batal',kelas:'btn-ghost',id:'kta-activate-cancel',onClick:()=>Modal.tutup()},
      {label:'Aktifkan KTA',kelas:'btn-primary',id:'btn-activate-kta',onClick:async()=>{
        const btn=document.getElementById('btn-activate-kta'); if(btn)btn.disabled=true;
        try{
          const current=firebase.auth().currentUser; if(!current)throw new Error('Sesi login tidak ditemukan.');
          const token=await current.getIdToken(true);
          const r=await fetch('/api/kta-account',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token,anggotaId:a.id,action:'activate'})});
          const data=await r.json().catch(()=>({})); if(!r.ok)throw new Error(data.error||`Gagal mengaktifkan KTA (${r.status}).`);
          a.ktaToken=data.ktaToken;
          _ktaReadCache.set(String(a.id), { at: Date.now(), data: { ...(a.ktaToken ? { ktaToken: a.ktaToken } : {}), ktaToken: data.ktaToken } });
          Modal.tutup(); tampilToast('Verifikasi KTA berhasil diaktifkan.','success');
          await renderKta(document.getElementById('content-area'),adminUser);
        }catch(err){if(btn)btn.disabled=false;tampilToast(err.message,'error');}
      }}
    ]
  });
}

async function previewKta(a, fromAll=false) {
  if (!a) return;
  const hasPhoto = !!String(a.foto||'').trim();
  const token = a.ktaToken || `member-${a.id}`;
  const target = `${location.origin}/k/${encodeURIComponent(token)}`;
  Modal.buka({judul:`Preview KTA · ${escapeHtmlKta(a.nama)}`, ukuran:'modal-xl', konten:`
    <div class="kta-preview-wrap">
      <div class="kta-preview-card"><div class="kta-preview-label">DEPAN</div><canvas id="kta-front-canvas" width="993" height="1536"></canvas></div>
      <div class="kta-preview-card"><div class="kta-preview-label">BELAKANG</div><canvas id="kta-back-canvas" width=993 height=1536 class="kta-preview-img"></canvas></div>
    </div>
    <div class="kta-meta"><strong>${escapeHtmlKta(a.nama)}</strong> · ${escapeHtmlKta(a.nomorInduk||'—')} · ${escapeHtmlKta(a.kelas||'—')} · ${escapeHtmlKta(a.jabatan||'Anggota')} · ${escapeHtmlKta(a.divisi||'—')}<br><span>${hasPhoto?'Foto ditemukan dan akan ditempatkan ke template.':'Foto belum diisi, generator menggunakan placeholder.'}</span></div>`, aksi:[{label:'Unduh Depan PNG',kelas:'btn-outline',id:'btn-kta-download-front',onClick:()=>downloadCanvasPng(document.getElementById('kta-front-canvas'),`KTA-${safeFile(a.nomorInduk||a.nama)}-depan.png`)},{label:'Unduh Belakang',kelas:'btn-outline',id:'btn-kta-download-back',onClick:async()=>{const c=await buildKtaBackCanvas(a,target);downloadCanvasPng(c,`KTA-${safeFile(a.nomorInduk||a.nama)}-belakang.png`)}},{label:'Unduh Semua',kelas:'btn-primary',id:'btn-kta-download-all',onClick:async()=>{const btn=document.getElementById('btn-kta-download-all');if(btn)btn.disabled=true;try{if(!window.JSZip)throw new Error('Library ZIP belum termuat.');const front=await buildKtaCanvas(a,target);const back=await buildKtaBackCanvas(a,target);const zip=new JSZip();zip.file(`KTA-${safeFile(a.nomorInduk||a.nama)}-depan.png`,await canvasToBlob(front));zip.file(`KTA-${safeFile(a.nomorInduk||a.nama)}-belakang.png`,await canvasToBlob(back));const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE'});const href=URL.createObjectURL(blob);const link=document.createElement('a');link.href=href;link.download=`KTA-${safeFile(a.nomorInduk||a.nama)}.zip`;link.click();setTimeout(()=>URL.revokeObjectURL(href),3000);}catch(err){tampilToast('Unduh semua gagal: '+err.message,'error');}finally{if(btn)btn.disabled=false;}}},{label:'Tutup',kelas:'btn-primary',id:'modal-tutup-kta-preview',onClick:()=>Modal.tutup()}]});
  setTimeout(async()=>{await renderKtaCanvas(a,target); await renderKtaBackCanvas(a,target);},0);
}

function safeFile(v){return String(v||'KTA').replace(/[^a-z0-9_-]+/gi,'_').slice(0,80)}
function downloadCanvasPng(canvas,name){if(!canvas)return; const a=document.createElement('a'); a.href=canvas.toDataURL('image/png'); a.download=name; a.click();}
function downloadImage(src,name){const a=document.createElement('a');a.href=src;a.download=name;a.click();}
function canvasToBlob(canvas){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Canvas tidak dapat diekspor.')),'image/png'));}

async function buildKtaCanvas(a,target) {
  const canvas=document.createElement('canvas'); canvas.width=993; canvas.height=1536; const ctx=canvas.getContext('2d');
  const bg=await loadKtaImage('assets/kta-front-template.png'); ctx.drawImage(bg,0,0,993,1536);
  // Full inner photo area. The old height (532px) left a 6–7px strip of the template's green landscape visible below the photo.
  const px=245,py=438,pw=503,ph=539; ctx.save();ctx.beginPath();ctx.rect(px,py,pw,ph);ctx.clip(); const photo=await tryLoadKtaPhoto(a.foto); if(photo){const scale=Math.max(pw/photo.width,ph/photo.height),w=photo.width*scale,h=photo.height*scale;ctx.drawImage(photo,px+(pw-w)/2,py+(ph-h)/2,w,h);}else{ctx.fillStyle='#d9edf7';ctx.fillRect(px,py,pw,ph);ctx.fillStyle='#fff';ctx.font='bold 54px Inter, Arial';ctx.textAlign='center';ctx.fillText('FOTO',px+pw/2,py+ph/2);ctx.font='28px Inter, Arial';ctx.fillText('Belum tersedia',px+pw/2,py+ph/2+48);}ctx.restore();
  ctx.textAlign='center';ctx.fillStyle='#fff';ctx.font='52px Inter, Arial';fitText(ctx,a.nama||'Nama Anggota PMR',496,1080,820,52);ctx.font='34px Inter, Arial';ctx.fillText(a.nomorInduk||'NOMOR INDUK',496,1150);
  try{const box=document.createElement('div');box.style.cssText='position:fixed;left:-99999px;top:-99999px;background:#fff;padding:8px';document.body.appendChild(box);new QRCode(box,{text:target,width:180,height:180,colorDark:'#000',colorLight:'#fff',correctLevel:QRCode.CorrectLevel.M});await new Promise(r=>setTimeout(r,40));const q=box.querySelector('canvas')||box.querySelector('img');if(q){if(q.tagName==='IMG')await waitImg(q);ctx.drawImage(q,48,1310,170,170);}box.remove();}catch(e){console.warn('[KTA] QR gagal:',e);}
  return canvas;
}
async function renderKtaCanvas(a,target){const canvas=await buildKtaCanvas(a,target);const host=document.getElementById('kta-front-canvas');if(!host)return;host.getContext('2d').drawImage(canvas,0,0);}
async function buildKtaBackCanvas(a,target){
  const canvas=document.createElement('canvas'); canvas.width=993; canvas.height=1536; const ctx=canvas.getContext('2d');
  const bg=await loadKtaImage('assets/kta-back-template.png'); ctx.drawImage(bg,0,0,993,1536);
  try{
    const box=document.createElement('div'); box.style.cssText='position:fixed;left:-99999px;top:-99999px;background:#fff;padding:8px'; document.body.appendChild(box);
    new QRCode(box,{text:target,width:210,height:210,colorDark:'#000',colorLight:'#fff',correctLevel:QRCode.CorrectLevel.M});
    await new Promise(r=>setTimeout(r,40));
    const q=box.querySelector('canvas')||box.querySelector('img');
    if(q){if(q.tagName==='IMG')await waitImg(q); ctx.drawImage(q,391,785,210,210);}
    box.remove();
  }catch(e){console.warn('[KTA] QR belakang gagal:',e);}
  return canvas;
}
async function renderKtaBackCanvas(a,target){const canvas=await buildKtaBackCanvas(a,target);const host=document.getElementById('kta-back-canvas');if(!host)return;host.getContext('2d').drawImage(canvas,0,0);}

function fitText(ctx,text,x,y,maxW,size){let s=size;ctx.font=`${s}px Inter, Arial`;while(ctx.measureText(text).width>maxW&&s>22){s-=1;ctx.font=`${s}px Inter, Arial`;}ctx.fillText(text,x,y)}
function loadKtaImage(src){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});}
function waitImg(img){return img.complete?Promise.resolve():new Promise(r=>{img.onload=r;img.onerror=r;});}
async function tryLoadKtaPhoto(src){
  if(!src) return null;
  let url=String(src).trim();
  try{
    if(/drive\.google\.com/i.test(url)){
      const id=(url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)||url.match(/[?&]id=([a-zA-Z0-9_-]+)/)||url.match(/\/d\/([a-zA-Z0-9_-]+)/))?.[1];
      if(id) url=`/api/kta-photo?id=${encodeURIComponent(id)}`;
      else if(/^https?:\/\/drive\.google\.com/i.test(url)) url=`/api/kta-photo?url=${encodeURIComponent(url)}`;
    }
    const i=new Image();
    await new Promise((res)=>{i.onload=res;i.onerror=()=>res();i.src=url;setTimeout(res,8000)});
    return i.naturalWidth?i:null;
  }catch{return null}
}

let PAGES = {};

function userRoleTitlePlaceholder() {
  return "Beranda";
}

function _initDashboard(user) {
  /* ── Info user di sidebar/topbar ── */
  const roleConf = ROLES[user.role] || { label:user.role, badge:"badge-gray" };
  document.querySelectorAll(".js-user-name").forEach(el => el.textContent = user.nama);
  document.querySelectorAll(".js-user-role").forEach(el => {
    el.textContent = roleConf.label;
    el.className = "badge " + roleConf.badge;
  });
  document.querySelectorAll(".js-user-avatar").forEach(el => el.textContent = getInisial(user.nama));

  /* ── Sidebar toggle (mobile) ── */
  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("sidebar-overlay");
  function openSidebar()  { sidebar.classList.add("open"); overlay.classList.add("open"); document.body.style.overflow="hidden"; }
  function closeSidebar() { sidebar.classList.remove("open"); overlay.classList.remove("open"); document.body.style.overflow=""; }
  document.querySelectorAll(".js-sidebar-toggle").forEach(btn => btn.addEventListener("click", () =>
    sidebar.classList.contains("open") ? closeSidebar() : openSidebar()
  ));
  overlay.addEventListener("click", closeSidebar);

  /* ── Toggle Expanded ↔ Mini (desktop) ──
     Murni preferensi tampilan lokal, disimpan di localStorage supaya
     state-nya dipertahankan saat pindah halaman maupun reload. Tidak
     menyentuh Firebase/Firestore sama sekali. */
  const btnCollapse = document.getElementById("btn-collapse-sidebar");
  if (btnCollapse) {
    if (localStorage.getItem("pmr_sidebar_collapsed") === "1") {
      sidebar.classList.add("collapsed");
      btnCollapse.setAttribute("aria-label", "Perluas sidebar");
      btnCollapse.title = "Perluas sidebar";
    }
    btnCollapse.addEventListener("click", () => {
      const isCollapsed = sidebar.classList.toggle("collapsed");
      localStorage.setItem("pmr_sidebar_collapsed", isCollapsed ? "1" : "0");
      const label = isCollapsed ? "Perluas sidebar" : "Ciutkan sidebar";
      btnCollapse.setAttribute("aria-label", label);
      btnCollapse.title = label;
    });
  }

  /* ── Navigasi SPA-lite ── */
  const contentArea = document.getElementById("content-area");
  const navLinks    = document.querySelectorAll(".sidebar-link[data-page]");
  const topbarTitle = document.getElementById("topbar-title");

  PAGES = {
    beranda:    { title:"Beranda", render:renderBeranda },
    anggota:    { title:"Data Anggota", render:(el,u)=>u.role === "anggota" ? renderMemberPortal(el,u) : renderAnggota(el,u) },
    "persetujuan-anggota": { title:"Persetujuan Anggota PMR", render:renderPersetujuanAnggota },
    kta:        { title:"KTA PMR", render:renderKta },
    kegiatan:   { title:"Kegiatan",     render:renderKegiatan   },
    presensi:   { title:"Presensi",     render:renderPresensi   },
    piket:      { title:"Piket",        render:renderPiket      },
    upacara:    { title:"Petugas Upacara", render:renderUpacara },
    keuangan:   { title:"Keuangan",     render:renderKeuangan   },
    inventaris: { title:"Inventaris",   render:renderInventaris },
    laporan:    { title:"Laporan",      render:renderLaporan    },
    "aktivitas-sistem": { title:"Aktivitas Sistem", render:renderActivityLog },
    pengurus:   { title:"Pengurus",     render:renderPengurus   },
    /* [F6.0] Manajemen Konten Publik — BARU, murni ditambahkan,
       tidak menyentuh entri di atas maupun di bawah. */
    "konten-artikel":     { title:"Manajemen Artikel",     render:(el,user)=>renderKontenAdmin(el,user,"artikel") },
    "konten-video":       { title:"Manajemen Video",       render:(el,user)=>renderKontenAdmin(el,user,"video") },
    "konten-poster":      { title:"Manajemen Poster",      render:(el,user)=>renderKontenAdmin(el,user,"poster") },
    "konten-dokumentasi": { title:"Manajemen Dokumentasi", render:(el,user)=>renderKontenAdmin(el,user,"dokumentasi") },
    pengaturan: { title:"Pengaturan",   render:renderPengaturan },
    profilsaya: { title:"Profil Saya",  render:renderProfilSaya }
  };

  /* ── Portal khusus role ANGGOTA ──
     Anggota tidak memakai sidebar/bottom-nav. Semua kebutuhan anggota
     dirender dalam satu halaman (#anggota) dengan satu tombol Pengaturan.
     KTA publik tetap melalui /k/<token> dan tetap terhubung ke token KTA. */
  if (user.role === "anggota") {
    document.body.classList.add("member-portal-mode");
    document.querySelectorAll(".sidebar-link").forEach(link => { link.style.display = "none"; });
    document.querySelectorAll(".sidebar,.bottom-nav,.topbar").forEach(node => { node.style.display = "none"; });
  }

  function navigateTo(pageId) {
    /* Route guard lapis UI: portal khusus tidak boleh keluar dari
       satu halaman hanya dengan mengubah hash. Firestore Rules tetap
       menjadi lapisan keamanan utama untuk data. */
    if (user.role === "anggota" && pageId !== "anggota") pageId = "anggota";
    /* Dashboard utama adalah satu-satunya dashboard untuk Admin, Pembina, dan Pengurus.
       Route lama #pembina dinormalisasi ke #beranda agar tidak ada dashboard khusus
       yang kembali muncul karena cache, bookmark lama, atau tombol versi sebelumnya. */
    if (pageId === "pembina") pageId = "beranda";
    document.body.classList.remove("pembina-mode", "pembina-dashboard-mode", "admin-dashboard-mode");

    const page = PAGES[pageId];
    if (!page) return;
    navLinks.forEach(a => a.classList.toggle("active", a.dataset.page === pageId));
    topbarTitle.textContent = page.title;
    contentArea.innerHTML = "";
    page.render(contentArea, user);
    closeSidebar();
    history.replaceState(null, "", "#" + pageId);
  }

  /* Dashboard utama dipakai bersama oleh Admin, Pembina, dan Pengurus.
     Link dashboard Pembina lama disembunyikan agar tidak ada jalur UI ganda. */
  document.querySelectorAll(".nav-management-overview").forEach(link => {
    link.style.display = "none";
  });

  /* Aktivitas Sistem hanya untuk Admin. Sembunyikan di UI, Rules tetap menjadi lapisan keamanan. */
  document.querySelectorAll(".nav-activity-admin").forEach(link => {
    link.style.display = user.role === "admin" ? "flex" : "none";
  });

  navLinks.forEach(a => a.addEventListener("click", e => { e.preventDefault(); navigateTo(a.dataset.page); }));

  let initPage = location.hash.replace("#","");
  if (!initPage) initPage = "beranda";
  if (initPage === "pembina" || !(initPage in PAGES)) initPage = "beranda";
  navigateTo(initPage);

  /* ── Notifikasi ── */
  Notif.init("btn-notif", "notif-dropdown", "notif-badge");

  /* ── Logout ── */
  document.getElementById("btn-logout").addEventListener("click", () => {
    Modal.konfirmasi("Yakin ingin keluar dari sesi ini?", () => {
      DB.stopListeners();
      logout();
    });
  });

  /* ── Mode indikator ── */
  if (!FIREBASE_ENABLED) {
    const bar = document.createElement("div");
    bar.id = "demo-bar";
    bar.innerHTML = `
      <div style="position:fixed;bottom:0;left:0;right:0;
        background:var(--warning-bg);border-top:1px solid var(--warning);
        padding:6px 20px;font-size:0.75rem;color:var(--warning);
        display:flex;align-items:center;justify-content:center;gap:8px;z-index:30">
        <strong>MODE DEMO</strong> — Data tidak disimpan ke server.
        Aktifkan Firebase di <code>js/firebase-config.js</code> untuk mode produksi.
      </div>`;
    document.body.appendChild(bar);
  }
}
