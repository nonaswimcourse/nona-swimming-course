/* Scan absensi QR + cetak kartu member */
(() => {
const PREFIX = "NSC:";
const HALAMAN = "https://nonaswimmingcourse.pro/absensi/peserta.html?nama=";
// Terima QR berisi tautan (baru) maupun "NSC:NAMA" (lama)
const namaDariKode = kode => {
  if (kode.toUpperCase().startsWith(PREFIX)) return normalizeNama(kode.slice(PREFIX.length));
  try { return normalizeNama(new URL(kode).searchParams.get("nama")); } catch (e) { return ""; }
};
const jumlah = (nama, hadir) => {
  const target = getTargetPertemuanKelas(getKelasSiswa(nama));
  return `Latihan ke-${hadir} dari ${target}, sisa ${Math.max(target - hadir, 0)}`;
};
const KERTAS = { A4: [210, 297], F4: [215, 330], A3: [297, 420], Letter: [215.9, 279.4] };
const AWAL = { kertas: "A4", arah: "portrait", lebar: 43, tinggi: 25, atas: 5, kiri: 5, jarakX: 3, jarakY: 4, posisi: "tengah", balik: "panjang", geserX: 0, geserY: 0, rotasi: "datar" };
let atur = { ...AWAL };
try { Object.assign(atur, JSON.parse(localStorage.getItem("nsc_kartu_atur_v6") || "{}")); } catch (e) {}
const terpilih = new Set();

/* ---------- Tampilan ---------- */
const angka = (k, l) => `<div><label>${l} (mm)</label><input type="number" step="0.1" data-a="${k}"></div>`;
const pilih = (k, l, o) => `<div><label>${l}</label><select data-a="${k}">${o.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div>`;
document.querySelector(".tabs").insertAdjacentHTML("beforeend",
  `<button class="tab-btn" onclick="showTab('scan', this)"><i class="fa fa-qrcode"></i> Scan Absensi</button>
   <button class="tab-btn" onclick="showTab('kartu', this)"><i class="fa fa-id-card"></i> Kartu Member</button>`);
$("rekap").insertAdjacentHTML("afterend", `
<div id="scan" class="card hidden"><h2>Scan Kartu Member</h2>
  <p class="hint-kontak">Arahkan kamera ke QR, atau klik kolom di bawah lalu pakai alat scanner USB.</p>
  <button type="button" class="btn btn-primary" id="btnKamera">Nyalakan kamera</button>
  <div id="kamera" style="max-width:360px;margin:12px auto"></div>
  <input type="text" id="kodeScan" placeholder="Hasil scanner USB, lalu Enter" autocomplete="off">
  <p id="hasilScan" role="status" style="font-weight:700;font-size:1.1rem"></p></div>
<div id="kartu" class="card hidden"><h2>Cetak Kartu Member</h2>
  <div class="kartu-grid">${pilih("kertas", "Ukuran kertas", Object.keys(KERTAS).map(k => [k, k]))}
    ${pilih("arah", "Orientasi", [["portrait", "Tegak"], ["landscape", "Mendatar"]])}
    ${angka("lebar", "Lebar kartu")}${angka("tinggi", "Tinggi kartu")}${angka("atas", "Margin atas/bawah")}${angka("kiri", "Margin kiri/kanan")}
    ${pilih("rotasi", "Arah stiker di kertas", [["datar", "Tegak (tidak diputar)"], ["putar", "Diputar 90°"]])}
    ${angka("jarakX", "Jarak mendatar minimum")}${angka("jarakY", "Jarak tegak")}
    ${pilih("posisi", "Posisi cetak", [["tengah", "Tengah kertas"], ["pojok", "Pojok kiri atas"]])}
    ${pilih("balik", "Bolak-balik: balik pada", [["panjang", "Sisi panjang"], ["pendek", "Sisi pendek"]])}
    ${angka("geserX", "Koreksi belakang →")}${angka("geserY", "Koreksi belakang ↓")}</div>
  <p><input type="text" id="cariKartu" placeholder="Cari nama..."> <label><input type="checkbox" id="semua"> Pilih semua yang tampil</label></p>
  <div id="daftarKartu" style="max-height:200px;overflow:auto;border:1px solid #dbe3ef;border-radius:12px;padding:8px"></div>
  <p id="infoKartu" role="status"></p>
  <div id="pratinjau" style="display:flex;flex-wrap:wrap;gap:12px"></div>
  <button type="button" class="btn btn-primary" id="btnPdf">Buat PDF siap cetak</button></div>`);
document.head.insertAdjacentHTML("beforeend", `<style>.tabs{flex-wrap:wrap}.kartu-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}#daftarKartu label{display:block}#daftarKartu input,#semua{width:auto}#pratinjau canvas{width:min(100%,300px);border:1px solid #94a3b8;background:#fff}</style>`);

/* ---------- Scan ---------- */
let sibuk = false, kamera = null, terakhir = "", waktuTerakhir = 0;
const pesan = (t, ok) => { $("hasilScan").textContent = t; $("hasilScan").style.color = ok ? "#15803d" : "#b91c1c"; };

async function catatHadir(kode) {
  kode = String(kode).trim();
  if (sibuk || !kode || (kode === terakhir && Date.now() - waktuTerakhir < 5000)) return;
  sibuk = true; terakhir = kode; waktuTerakhir = Date.now();
  try {
    if (!await requireSessionOrAlert()) return;
    const nama = namaDariKode(kode);
    if (!kontakMap.has(nama)) return pesan("Kartu tidak dikenal. Cek apakah nama masih terdaftar.");
    // Ambil data terbaru dari server agar riwayat tidak tertimpa data lama
    const { data, error } = await supabaseClient.from(TABLE_NAME).select("*").eq("absensi", nama).maybeSingle();
    if (error) throw error;
    const lama = data ? normalizeDbRow(data) : null;
    const kini = new Date(), iso = kini.toISOString();
    if (lama?.riwayatCatatan.some(r => r.status === "Hadir" && new Date(r.tanggal).toDateString() === kini.toDateString()))
      return pesan(`${nama} sudah tercatat hadir hari ini. ${jumlah(nama, lama.hadir)}.`, true);
    const riwayat = tambahRiwayatCatatan(lama?.riwayatCatatan, "Absensi via scan kartu", iso, "Hadir");
    const { error: gagal } = await supabaseClient.from(TABLE_NAME).upsert({
      absensi: nama, nama, hadir: String((lama?.hadir || 0) + 1), tidak_hadir: String(lama?.tidakHadir || 0),
      catatan: serializeCatatanHistory(riwayat), tanggal: getTanggalTerakhirRiwayat(riwayat, iso),
      no_hp: lama?.no_hp || kontakMap.get(nama).no_hp || "", pdf_path: lama?.pdf_path || ""
    }, { onConflict: "absensi" });
    if (gagal) throw gagal;
    pesan(`Hadir: ${nama}, ${formatTanggalIndonesia(iso)} ${formatWaktuIndonesia(iso)}. ${jumlah(nama, (lama?.hadir || 0) + 1)}.`, true);
    muatDataDariCloud(false);
  } catch (e) {
    terakhir = ""; pesan("Gagal menyimpan, scan ulang. " + (e.message || ""));
  } finally { sibuk = false; }
}
$("kodeScan").addEventListener("keydown", e => { if (e.key === "Enter") { catatHadir(e.target.value); e.target.value = ""; } });
async function matikanKamera() {
  if (!kamera) return;
  const k = kamera; kamera = null;
  try { await k.stop(); k.clear(); } catch (e) {}
  $("btnKamera").textContent = "Nyalakan kamera";
}
$("btnKamera").onclick = async () => {
  if (kamera) return matikanKamera();
  try {
    kamera = new Html5Qrcode("kamera");
    await kamera.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, catatHadir);
    $("btnKamera").textContent = "Matikan kamera";
  } catch (e) { kamera = null; pesan("Kamera tidak bisa dibuka. Izinkan akses kamera (wajib HTTPS)."); }
};

/* ---------- Gambar kartu (lebar 1748, tinggi mengikuti ukuran kartu) ---------- */
const tinggiPx = () => Math.min(1240, Math.max(1000, Math.round(1748 * atur.tinggi / atur.lebar) || 1240));
const potong = img => {
  const h = tinggiPx(), c = kanvas(1748, h);
  c.getContext("2d").drawImage(img, 0, -(1240 - h) / 2);
  return c;
};
const muat = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Gambar gagal dimuat: " + src)); i.src = src; });
let aset;
const siapkan = () => aset ||= Promise.all([muat("kartu-depan.jpg"), muat("kartu-belakang.jpg"), document.fonts.load("800 160px Figtree")]).catch(e => { aset = null; throw e; });
const kanvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });

function depan(bg, nama) {
  const c = kanvas(1748, 1240), g = c.getContext("2d");
  g.drawImage(bg, 0, 0, 1748, 1240);
  g.fillStyle = "#D6A045"; g.textBaseline = "middle";
  let px = 214;
  do g.font = `800 ${px}px Figtree, sans-serif`; while (g.measureText(nama).width > 1420 && (px -= 4) > 60);
  g.fillText(nama, 122, 802, 1420);
  return potong(c);
}

function belakangKartu(bg, nama) {
  const c = kanvas(1748, 1240), g = c.getContext("2d");
  g.drawImage(bg, 0, 0, 1748, 1240);
  const qr = qrcode(0, "M");
  qr.addData(unescape(HALAMAN + encodeURIComponent(nama))); qr.make();
  // Modul gelap di atas panel emas agar terbaca semua scanner
  g.fillStyle = "#F8C366"; g.fillRect(455, 320, 760, 760);
  const n = qr.getModuleCount(), s = Math.floor(690 / n), x = 835 - n * s / 2, y = 700 - n * s / 2;
  g.fillStyle = "#0a0a0a";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) g.fillRect(x + k * s, y + r * s, s, s);
  return potong(c);
}

/* ---------- Tata letak (mm) ---------- */
function tata() {
  let [W, H] = KERTAS[atur.kertas];
  if (atur.arah === "landscape") [W, H] = [H, W];
  const sudut = atur.rotasi === "putar" ? 90 : 0;
  // w, h = ukuran stiker sebagaimana menempati kertas
  const [w, h] = sudut ? [atur.tinggi, atur.lebar] : [atur.lebar, atur.tinggi];
  const { jarakX, jarakY: jy, kiri, atas } = atur;
  const kol = Math.floor((W - 2 * kiri + jarakX) / (w + jarakX)), bar = Math.floor((H - 2 * atas + jy) / (h + jy));
  if (!(w > 0 && h > 0 && kol > 0 && bar > 0)) return null;
  // Rata kiri-kanan: sisa lebar dibagi ke sela antar kolom
  const jx = kol > 1 ? (W - 2 * kiri - kol * w) / (kol - 1) : 0;
  const x0 = kol > 1 ? kiri : (atur.posisi === "tengah" ? (W - w) / 2 : kiri);
  const y0 = atur.posisi === "tengah" ? (H - bar * h - (bar - 1) * jy) / 2 : atas;
  const slot = Array.from({ length: kol * bar }, (_, i) => ({ x: x0 + (i % kol) * (w + jx), y: y0 + Math.floor(i / kol) * (h + jy) }));
  // Sumbu balik kertas: tegak (cermin kiri-kanan) atau mendatar (cermin atas-bawah)
  const cerminX = (atur.arah === "portrait") === (atur.balik === "panjang");
  const belakang = slot.map(p => ({
    x: (cerminX ? W - p.x - w : p.x) + atur.geserX,
    y: (cerminX ? p.y : H - p.y - h) + atur.geserY
  }));
  return { W, H, w, h, slot, belakang, sudut, sudutBelakang: cerminX ? -sudut : 180 - sudut };
}
const putarKanvas = (img, derajat) => {
  if (!derajat) return img;
  const miring = Math.abs(derajat) === 90;
  const c = kanvas(miring ? img.height : img.width, miring ? img.width : img.height), g = c.getContext("2d");
  g.translate(c.width / 2, c.height / 2); g.rotate(derajat * Math.PI / 180);
  g.drawImage(img, -img.width / 2, -img.height / 2);
  return c;
};

/* ---------- Pratinjau & PDF ---------- */
let versi = 0;
async function pratinjau() {
  const v = ++versi, t = tata(), nama = [...terpilih];
  $("btnPdf").disabled = !t || !nama.length;
  if (!t) { $("pratinjau").replaceChildren(); return $("infoKartu").textContent = "Kartu tidak muat. Perkecil ukuran kartu atau margin."; }
  $("infoKartu").textContent = `${nama.length} kartu dipilih, ${t.slot.length} per lembar, ${Math.ceil(nama.length / t.slot.length)} lembar bolak-balik.` + (nama.length ? " Pratinjau lembar pertama:" : "");
  if (!nama.length) return $("pratinjau").replaceChildren();
  const [bgD, bgB] = await siapkan();
  if (v !== versi) return;
  const lembar = (posisi, gambar) => {
    const s = 3, c = kanvas(t.W * s, t.H * s), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    nama.slice(0, posisi.length).forEach((n, i) => g.drawImage(gambar(n), posisi[i].x * s, posisi[i].y * s, t.w * s, t.h * s));
    return c;
  };
  $("pratinjau").replaceChildren(lembar(t.slot, n => putarKanvas(depan(bgD, n), t.sudut)), lembar(t.belakang, n => putarKanvas(belakangKartu(bgB, n), t.sudutBelakang)));
}
$("btnPdf").onclick = async () => {
  try {
    const t = tata(), nama = [...terpilih], [bgD, bgB] = await siapkan();
    const doc = new jspdf.jsPDF({ unit: "mm", format: [t.W, t.H], orientation: atur.arah });
    for (let a = 0; a < nama.length; a += t.slot.length) {
      const isi = nama.slice(a, a + t.slot.length);
      if (a) doc.addPage();
      isi.forEach((n, i) => doc.addImage(putarKanvas(depan(bgD, n), t.sudut).toDataURL("image/jpeg", 0.92), "JPEG", t.slot[i].x, t.slot[i].y, t.w, t.h));
      doc.addPage();
      isi.forEach((n, i) => doc.addImage(putarKanvas(belakangKartu(bgB, n), t.sudutBelakang).toDataURL("image/jpeg", 0.92), "JPEG", t.belakang[i].x, t.belakang[i].y, t.w, t.h));
    }
    doc.save("kartu-member-nsc.pdf");
  } catch (e) { alert("Gagal membuat PDF: " + e.message); }
};
function daftar() {
  const q = normalizeNama($("cariKartu").value);
  $("daftarKartu").innerHTML = dataKontak.filter(k => k.nama.includes(q)).map(k =>
    `<label><input type="checkbox" value="${escapeHtml(k.nama)}" ${terpilih.has(k.nama) ? "checked" : ""}> ${escapeHtml(k.nama)}</label>`).join("") || "Belum ada peserta.";
}
const tandai = el => el.checked ? terpilih.add(el.value) : terpilih.delete(el.value);
$("daftarKartu").onchange = e => { tandai(e.target); pratinjau(); };
$("semua").onchange = e => { $("daftarKartu").querySelectorAll("input").forEach(i => { i.checked = e.target.checked; tandai(i); }); pratinjau(); };
$("cariKartu").oninput = daftar;
document.querySelectorAll("[data-a]").forEach(el => {
  el.value = atur[el.dataset.a];
  el.onchange = () => {
    atur[el.dataset.a] = el.type === "number" ? Number(el.value) : el.value;
    try { localStorage.setItem("nsc_kartu_atur_v6", JSON.stringify(atur)); } catch (e) {}
    pratinjau();
  };
});

const tabLama = window.showTab;
window.showTab = (tab, btn) => {
  $("scan").classList.add("hidden"); $("kartu").classList.add("hidden");
  if (tab !== "scan") matikanKamera();
  tabLama(tab, btn);
  if (tab === "kartu") { daftar(); pratinjau(); }
};
})();
