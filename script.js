/* ==========================================================
   PENGATURAN — ubah di sini saja
   ========================================================== */
const CONFIG = {
    // Animasi "Welcome" saat mesin dinyalakan
    showIntro: true,
    welcomeTop: 'Welcome to',
    companyName: 'Brothers Company',      // teks besar di animasi Welcome
    companyTag: 'Brothers Company Ltd.',  // teks kecil di strip bawah speedometer
    introDuration: 3600,                  // ms

    // Suara peringatan seatbelt (berulang selama seatbelt belum dipakai).
    // Tidak ada file suara di paket ini. Taruh file suara Anda di folder yang sama dengan
    // index.html dengan nama di bawah ini. Kosongkan ('') jika tidak ingin memakai suara.
    seatbeltSound: 'carseatbeltwarning.mp3',
    seatbeltVolume: 1,

    // true  = kedip merah dan suara hanya aktif kalau mesin hidup
    // false = aktif terus selama seatbelt belum dipakai
    warnOnlyWhenEngineOn: true,

    gearCount: 8,            // gear maju tertinggi yang ditampilkan (0 sampai 8)

    // Server hanya mengirim "gear 0" untuk netral dan mundur. Kalau gear 0 dan kendaraan
    // bergerak lebih cepat dari angka ini (m/s), yang tampil R. Kalau diam, yang tampil N.
    reverseSpeed: 0.6,

    labels: { drive: 'Drive', neutral: 'Neutral', reverse: 'Reverse' },

    rpmScaleMax: 9,          // dipakai untuk angka RPM dan membaca RPM asli (x1000)
    redline: 0.8,            // batas zona merah RPM (0 sampai 1)
    lowFuel: 0.2,            // di bawah ini bar fuel jadi merah
    lowHealth: 0.3,          // di bawah ini bar health jadi merah
    startupSweep: true,      // bar RPM menyapu penuh setelah animasi Welcome
    odometerUnit: 'mi',      // 'mi' atau 'km' (input setOdometer tetap dalam mil)

    // Format input setRPM: 'auto' = nilai 0 sampai 1 dibaca apa adanya, nilai di atas 1.5
    // dianggap RPM asli (misal 2500) dan dibagi (rpmScaleMax x 1000). Bisa juga 'normalized' atau 'raw'.
    rpmInput: 'auto',

    // true = selalu tampilkan panel debug. Di FiveM cukup tambahkan ?debug di akhir URL.
    debug: false
};

/* ========================================================== */

// max = kecepatan yang membuat bar kecepatan penuh (dalam satuan yang ditampilkan)
const SCALES = {
    0: { factor: 3.6,      unit: 'km/h',  max: 180 },
    1: { factor: 2.236936, unit: 'mph',   max: 112 },
    2: { factor: 1.943844, unit: 'knots', max: 98 }
};

const RPM_COUNT = 30;
const SPD_COUNT = 44;
const BAR_COUNT = 10;

// Semua nilai terakhir dari server disimpan di sini, lalu ditampilkan oleh fungsi render.
const data = {
    engine: false,
    seatbelts: false,
    speed: 0,          // m/s
    speedMode: 1,      // 0: KMH, 1: MPH, 2: Knots
    rpm: 0,            // 0 sampai 1
    fuel: 1,
    health: 1,
    gear: 0,
    lights: 0,         // 0: off, 1: on, 2: high beam
    odometer: 0        // mil
};

let ready = false;
let el = {};
let rpmSegs = [];
let spdSegs = [];
let fuelSegs = [];
let healthSegs = [];
let sweepValue = 0;
let introTimer = null;
let reverseLatched = false;
let lastGearKey = '';
let prevGearNum = null;       // gear angka sebelumnya, untuk penanda naik atau turun gigi
let shownSpeed = 0;           // angka kecepatan yang tampil (bergerak halus menuju nilai asli)
let shownRpm = 0;
let rpmPeak = 0;              // penanda puncak RPM yang turun pelan
let bootFill = 1;             // 0 sampai 1, dipakai saat bar terisi pelan setelah Welcome
let bootTimer = null;
let bootFillTimer = null;
let bootRun = 0;               // penanda putaran animasi boot, supaya putaran lama bisa dibatalkan
let rafOn = false;
let settleTimer = null;
let healthSeen = false;
let lastHealth = 1;
const prevSig = {};
const errors = [];

const clamp01 = n => Math.min(1, Math.max(0, Number(n) || 0));

// Menerima true/false, 1/0, dan teks "true"/"false"/"1"/"0" supaya tidak salah baca.
function toBool(v) {
    if (typeof v === 'string') {
        const t = v.trim().toLowerCase();
        return !(t === '' || t === 'false' || t === '0' || t === 'off' || t === 'null' || t === 'undefined');
    }
    return !!v;
}

function logError(e) {
    const msg = e && e.message ? e.message : String(e);
    errors.push(msg);
    if (errors.length > 5) errors.shift();
    if (window.console) console.error('[speedometer]', e);
}

/* ---------- Suara seatbelt ---------- */

let audio = null;
let audioUrl = '-';
let audioError = '';          // alasan terakhir kalau suara gagal (tampil di panel debug)
let alarmWanted = false;
let audioRetryAt = 0;
let audioAttempts = 0;
let lastPlayTry = 0;

function createAudio() {
    if (!CONFIG.seatbeltSound) return null;

    try {
        const a = new Audio();
        a.loop = true;
        a.preload = 'auto';
        a.volume = clamp01(CONFIG.seatbeltVolume);

        a.addEventListener('error', () => {
            const code = a.error ? a.error.code : '?';
            audioError = 'gagal memuat file (kode ' + code + ')';
            if (audio === a) audio = null;            // dibuat ulang pada percobaan berikutnya
            audioRetryAt = Date.now() + 3000;         // coba lagi 3 detik kemudian
        });
        a.addEventListener('playing', () => { audioError = ''; });

        // percobaan ulang memakai ?t= supaya hasil 404 yang tersimpan di cache tidak dipakai
        const bust = audioAttempts > 0 ? (CONFIG.seatbeltSound.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now() : '';
        audioAttempts++;
        a.src = CONFIG.seatbeltSound + bust;
        audioUrl = a.src;
        return a;
    } catch (e) {
        logError(e);
        return null;
    }
}

function ensureAudio() {
    if (audio || !CONFIG.seatbeltSound) return audio;
    if (Date.now() < audioRetryAt) return null;
    audio = createAudio();
    return audio;
}

function setAlarm(on) {
    alarmWanted = on;
    if (!CONFIG.seatbeltSound) return;

    if (!on) {
        if (audio && !audio.paused) {
            audio.pause();
            audio.currentTime = 0;
        }
        return;
    }

    const a = ensureAudio();
    if (!a || !a.paused) return;

    const now = Date.now();
    if (now - lastPlayTry < 500) return;              // jangan mencoba terus-menerus
    lastPlayTry = now;

    const p = a.play();
    if (p && p.catch) {
        p.catch(err => {
            audioError = 'play ditolak: ' + (err && err.name ? err.name : err);
        });
    }
}

// Selama suara dibutuhkan tapi belum bunyi (file baru aktif, atau browser menolak autoplay),
// coba lagi setiap detik. Sentuhan atau klik pertama juga langsung mencoba memutar.
setInterval(() => { if (alarmWanted) setAlarm(true); }, 1000);
['pointerdown', 'keydown', 'touchstart'].forEach(type => {
    window.addEventListener(type, () => { if (alarmWanted) setAlarm(true); }, { passive: true });
});

/* ---------- Fungsi render (menampilkan data ke layar) ---------- */

function setLit(list, count, hotFrom) {
    for (let i = 0; i < list.length; i++) {
        const lit = i < count;
        const seg = list[i];
        if (seg._lit !== lit) {
            seg._lit = lit;
            seg.classList.toggle('lit', lit);
        }
        if (hotFrom !== undefined) {
            const hot = i >= hotFrom;
            if (seg._hot !== hot) {
                seg._hot = hot;
                seg.classList.toggle('hot', hot);
            }
        }
    }
}

// Memberi kilatan cincin singkat pada ikon ketika statusnya berubah (bukan saat pertama kali tampil).
function pingIf(key, elm, sig) {
    if (prevSig[key] === undefined) { prevSig[key] = sig; return; }
    if (prevSig[key] === sig) return;
    prevSig[key] = sig;
    elm.classList.remove('ping');
    void elm.offsetWidth;
    elm.classList.add('ping');
    clearTimeout(elm._pingTimer);
    elm._pingTimer = setTimeout(() => elm.classList.remove('ping'), 800);
}

function renderEngine() {
    if (!ready) return;
    el.hud.classList.toggle('engine-off', !data.engine);
    el.engine.classList.toggle('on', data.engine);
    pingIf('engine', el.engine, data.engine);
}

function renderSeatbelt() {
    if (!ready) return;

    const warnNow = !data.seatbelts && (!CONFIG.warnOnlyWhenEngineOn || data.engine);

    el.seatbelts.classList.toggle('ok', data.seatbelts);
    el.seatbelts.classList.toggle('bad', warnNow);
    el.seatbelts.classList.toggle('warn', !data.seatbelts && !warnNow);
    el.hud.classList.toggle('no-belt', warnNow);
    pingIf('belt', el.seatbelts, (data.seatbelts ? 'ok' : (warnNow ? 'bad' : 'warn')));
    setAlarm(warnNow);
}

function renderSpeed() {
    if (!ready) return;
    const sc = SCALES[data.speedMode] || SCALES[1];
    const value = data.speed * sc.factor;

    el.speedUnit.textContent = sc.unit;
    // bar langsung mengikuti nilai asli (atau sapuan animasi kalau lebih tinggi)
    setLit(spdSegs, Math.round(Math.max(clamp01(value / sc.max), sweepValue) * SPD_COUNT));
    kick();           // angka bergerak halus menuju nilai asli
    renderGear();     // R atau N bergantung pada kecepatan
}

function renderRpm() {
    if (!ready) return;
    // Saat animasi sapuan, tampilkan yang lebih tinggi antara RPM asli dan sapuan,
    // jadi nilai asli tidak pernah tertutup.
    const shown = Math.max(data.rpm, sweepValue);
    setLit(rpmSegs, Math.round(shown * RPM_COUNT), Math.floor(CONFIG.redline * RPM_COUNT));
    el.hud.classList.toggle('redline', data.engine && data.rpm >= CONFIG.redline);
    kick();
}

function renderMeter(segs, valueEl, rowEl, value, lowLimit) {
    const v = clamp01(value);
    const full = v <= 0 ? 0 : Math.max(1, Math.round(v * BAR_COUNT));
    setLit(segs, Math.round(full * bootFill));
    valueEl.textContent = `${Math.round(v * 100)}%`;
    rowEl.classList.toggle('low', v <= lowLimit);
}

function renderFuel() {
    if (ready) renderMeter(fuelSegs, el.fuel, el.fuelRow, data.fuel, CONFIG.lowFuel);
}

function renderHealth() {
    if (ready) renderMeter(healthSegs, el.health, el.healthRow, data.health, CONFIG.lowHealth);
}

/* ---------- Gerak halus: angka kecepatan, angka RPM, dan penanda puncak RPM ---------- */

function currentTargets() {
    const sc = SCALES[data.speedMode] || SCALES[1];
    return {
        speed: data.speed * sc.factor,
        rpm: data.rpm * CONFIG.rpmScaleMax,
        cur: Math.round(Math.max(data.rpm, sweepValue) * RPM_COUNT)
    };
}

function paintMotion(cur) {
    el.speed.textContent = Math.round(shownSpeed);
    el.rpmNum.textContent = shownRpm.toFixed(1);

    // penanda puncak: satu segmen di atas bar RPM yang turun pelan
    const idx = rpmPeak > cur ? Math.round(rpmPeak) - 1 : -1;
    for (let i = 0; i < rpmSegs.length; i++) {
        const on = i === idx && idx >= cur;
        if (rpmSegs[i]._peak !== on) {
            rpmSegs[i]._peak = on;
            rpmSegs[i].classList.toggle('peak', on);
        }
    }
}

function tick() {
    rafOn = false;
    const t = currentTargets();
    let again = false;

    if (Math.abs(shownSpeed - t.speed) > 0.45) { shownSpeed += (t.speed - shownSpeed) * 0.4; again = true; }
    else shownSpeed = t.speed;

    if (Math.abs(shownRpm - t.rpm) > 0.03) { shownRpm += (t.rpm - shownRpm) * 0.3; again = true; }
    else shownRpm = t.rpm;

    if (rpmPeak > t.cur) { rpmPeak = Math.max(t.cur, rpmPeak - 0.3); again = true; }
    else rpmPeak = t.cur;

    paintMotion(t.cur);
    if (again) { rafOn = true; requestAnimationFrame(tick); }
}

// Langsung menampilkan nilai akhir (dipakai saat awal dan sebagai pengaman kalau animasi tertahan).
function settle() {
    const t = currentTargets();
    shownSpeed = t.speed;
    shownRpm = t.rpm;
    rpmPeak = t.cur;
    paintMotion(t.cur);
}

function kick() {
    if (!ready) return;
    if (!rafOn) { rafOn = true; requestAnimationFrame(tick); }
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { rafOn = false; settle(); }, 1800);
}

// Gear lebih dari 0 tampil sebagai angka. Gear 0 tampil R kalau kendaraan bergerak, N kalau diam.
function renderGear() {
    if (!ready) return;
    const g = Math.min(CONFIG.gearCount, Math.max(0, Math.floor(Number(data.gear) || 0)));
    let key, text, label;

    if (g > 0) {
        reverseLatched = false;
        key = 'd';
        text = String(g);
        label = CONFIG.labels.drive;
    } else {
        // jeda kecil supaya tidak berkedip antara R dan N di sekitar batas kecepatan
        if (data.speed >= CONFIG.reverseSpeed) reverseLatched = true;
        else if (data.speed < CONFIG.reverseSpeed / 3) reverseLatched = false;

        if (reverseLatched) {
            key = 'r'; text = 'R'; label = CONFIG.labels.reverse;
        } else {
            key = 'n'; text = 'N'; label = CONFIG.labels.neutral;
        }
    }

    el.gearBox.classList.toggle('is-r', key === 'r');
    el.gearBox.classList.toggle('is-n', key === 'n');

    // penanda naik atau turun gigi (hanya untuk perpindahan antar angka)
    const num = g > 0 ? g : null;
    if (num !== null && prevGearNum !== null && num !== prevGearNum) {
        const up = num > prevGearNum;
        el.gearTrend.className = 'gt';
        void el.gearTrend.offsetWidth;
        el.gearTrend.className = 'gt ' + (up ? 'up' : 'down');
        el.gearBox.classList.remove('shift-up', 'shift-down');
        void el.gearBox.offsetWidth;
        el.gearBox.classList.add(up ? 'shift-up' : 'shift-down');
        clearTimeout(el.gearBox._shiftTimer);
        el.gearBox._shiftTimer = setTimeout(() => el.gearBox.classList.remove('shift-up', 'shift-down'), 650);
    } else if (num === null) {
        // N atau R: bersihkan sisa penanda supaya denyut amber saat mundur tidak tertimpa
        el.gearTrend.className = 'gt';
        el.gearBox.classList.remove('shift-up', 'shift-down');
    }
    prevGearNum = num;

    if (el.gear.textContent !== text) {
        el.gear.textContent = text;
        el.gearState.textContent = label;
        el.gearBox.classList.remove('pop');
        void el.gearBox.offsetWidth;
        el.gearBox.classList.add('pop');
    } else if (key !== lastGearKey) {
        el.gearState.textContent = label;
    }
    lastGearKey = key;
}

function renderLights() {
    if (!ready) return;
    el.headlights.classList.toggle('on', data.lights === 1);
    el.headlights.classList.toggle('high', data.lights === 2);
    pingIf('lights', el.headlights, data.lights);
}

function renderOdometer() {
    if (!ready) return;
    const km = CONFIG.odometerUnit === 'km';
    const value = (km ? data.odometer * 1.609344 : data.odometer) * bootFill;

    el.odometer.textContent = String(Math.floor(value)).padStart(7, '0');
    el.odoUnit.textContent = km ? 'km' : 'mi';
}

function renderAll() {
    renderEngine();
    renderSeatbelt();
    renderSpeed();
    renderRpm();
    renderFuel();
    renderHealth();
    renderGear();
    renderLights();
    renderOdometer();
}

/* ---------- Animasi Welcome dan sapuan RPM ---------- */

function sweepRpm() {
    if (!CONFIG.startupSweep) return;

    const duration = 1200;
    const start = Date.now();

    function step() {
        const t = (Date.now() - start) / duration;
        if (t >= 1) {
            sweepValue = 0;
            renderRpm();
            renderSpeed();
            return;
        }
        sweepValue = t < 0.5 ? t * 2 : (1 - t) * 2;
        renderRpm();
        renderSpeed();
        requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
}

function easeOut(t) { return 1 - Math.pow(1 - t, 3); }

// Urutan "power on" setelah Welcome: panel masuk satu per satu, ikon menyala bergantian,
// bar fuel dan health terisi pelan, odometer menghitung naik, bar RPM dan kecepatan menyapu.
function playBoot() {
    const run = ++bootRun;
    clearTimeout(bootTimer);
    clearTimeout(bootFillTimer);
    el.hud.classList.add('boot');
    bootTimer = setTimeout(() => el.hud.classList.remove('boot'), 2400);

    const start = Date.now();
    const duration = 1200;
    bootFill = 0;
    renderFuel(); renderHealth(); renderOdometer();

    (function step() {
        if (run !== bootRun) return;
        const t = (Date.now() - start) / duration;
        if (t >= 1) {
            bootFill = 1;
            renderFuel(); renderHealth(); renderOdometer();
            return;
        }
        bootFill = easeOut(t);
        renderFuel(); renderHealth(); renderOdometer();
        requestAnimationFrame(step);
    })();

    // pengaman kalau animasi tertahan
    bootFillTimer = setTimeout(() => {
        if (run !== bootRun) return;
        bootFill = 1;
        renderFuel(); renderHealth(); renderOdometer();
    }, duration + 500);

    sweepRpm();
}

function playIntro() {
    clearTimeout(introTimer);

    if (!CONFIG.showIntro) {
        playBoot();
        return;
    }

    el.hud.classList.add('intro-on');
    introTimer = setTimeout(() => {
        el.hud.classList.remove('intro-on');
        playBoot();
    }, CONFIG.introDuration);
}

function stopIntro() {
    bootRun++;
    clearTimeout(introTimer);
    clearTimeout(bootTimer);
    clearTimeout(bootFillTimer);
    if (el.hud) el.hud.classList.remove('intro-on', 'boot');
    sweepValue = 0;
    bootFill = 1;
    renderFuel(); renderHealth(); renderOdometer();
}

// Mengecilkan huruf nama perusahaan otomatis supaya selalu muat di dalam panel.
function fitWelcome() {
    const o = el.welName;
    let size = 42;

    o.textContent = CONFIG.companyName;
    o.style.fontSize = size + 'px';
    while (o.offsetWidth > 440 && size > 16) {
        size -= 2;
        o.style.fontSize = size + 'px';
    }
}

/* ---------- Fungsi publik (sama seperti template asli) ---------- */

/**
 * @param {boolean} state - true jika mesin hidup.
 */
function setEngine(on) {
    const was = data.engine;
    data.engine = toBool(on);

    if (ready) {
        if (data.engine && !was) playIntro();
        if (!data.engine && was) stopIntro();
    }

    renderEngine();
    renderSeatbelt();
    renderRpm();
}

/**
 * @param {number} speed - Kecepatan dalam meter per detik (m/s).
 */
function setSpeed(speed) {
    data.speed = Math.abs(Number(speed) || 0);
    renderSpeed();
}

/**
 * @param {number} rpm - Nilai RPM dari 0 sampai 1.
 */
function setRPM(rpm) {
    const n = Number(rpm) || 0;
    const raw = CONFIG.rpmInput === 'raw' || (CONFIG.rpmInput === 'auto' && n > 1.5);
    data.rpm = clamp01(raw ? n / (CONFIG.rpmScaleMax * 1000) : n);
    renderRpm();
}

/**
 * @param {number} fuel - Level bensin dari 0 sampai 1.
 */
function setFuel(fuel) {
    data.fuel = fuel;
    renderFuel();
}

/**
 * @param {number} health - Kondisi kendaraan dari 0 sampai 1.
 */
function setHealth(health) {
    const v = clamp01(health);
    // kendaraan terkena damage: bar health bergetar sebentar (nilai pertama hanya jadi patokan)
    if (ready && healthSeen && v < lastHealth - 0.015) {
        el.healthRow.classList.remove('hit');
        void el.healthRow.offsetWidth;
        el.healthRow.classList.add('hit');
        clearTimeout(el.healthRow._hitTimer);
        el.healthRow._hitTimer = setTimeout(() => el.healthRow.classList.remove('hit'), 800);
    }
    healthSeen = true;
    lastHealth = v;

    data.health = health;
    renderHealth();
}

/**
 * @param {number|string} gear - Gear saat ini (0 sampai 8). 0 menjadi N atau R.
 */
function setGear(gear) {
    data.gear = gear;
    renderGear();
}

/**
 * @param {number} state - 0: Off, 1: On, 2: High Beam.
 */
function setHeadlights(level) {
    data.lights = Number(level) || 0;
    renderLights();
}

/**
 * Sein dan kunci sudah dihapus dari tampilan. Dua fungsi ini sengaja dibiarkan kosong supaya server
 * yang masih memanggilnya tidak menimbulkan error pada pemanggilan fungsi lainnya.
 */
function setLeftIndicator() {}
function setRightIndicator() {}

/**
 * @param {boolean} state - true jika seatbelt dipakai.
 */
function setSeatbelts(on) {
    data.seatbelts = toBool(on);
    renderSeatbelt();
}

/**
 * @param {number} mode - 0: KMH, 1: MPH, 2: Knots.
 */
function setSpeedMode(mode) {
    data.speedMode = SCALES[mode] ? Number(mode) : 1;
    renderSpeed();
}

/**
 * @param {number} distance - Jarak dalam mil.
 */
function setOdometer(distance) {
    data.odometer = Math.max(0, Number(distance) || 0);
    renderOdometer();
}

/**
 * Tambahan: tampilkan atau sembunyikan seluruh HUD (suara ikut berhenti saat disembunyikan).
 * @param {boolean} visible
 */
function setVisible(visible) {
    visible = toBool(visible);
    if (ready) el.hud.classList.toggle('hidden', !visible);
    if (!visible) setAlarm(false);
    else renderSeatbelt();
}

/* ---------- Membuat elemen ---------- */

function makeSegs(container, count, colorOf) {
    const list = [];
    const frag = document.createDocumentFragment();

    for (let i = 0; i < count; i++) {
        const seg = document.createElement('i');
        if (colorOf) seg.style.setProperty('--k', colorOf(i / (count - 1)));
        frag.appendChild(seg);
        list.push(seg);
    }
    container.appendChild(frag);
    return list;
}

// tinta -> amber -> merah
function rpmColor(t) {
    return t < 0.7 ? '#14171a' : (t < 0.8 ? '#e6a732' : '#c24437');
}

/* ---------- Pesan dari server (opsional) dan panel debug ---------- */

const API_NAMES = ['setEngine', 'setSpeed', 'setRPM', 'setFuel', 'setHealth', 'setGear',
    'setHeadlights', 'setLeftIndicator', 'setRightIndicator', 'setSeatbelts',
    'setSpeedMode', 'setOdometer', 'setVisible'];

// Setiap fungsi dibungkus supaya satu error tidak mematikan fungsi lainnya.
API_NAMES.forEach(name => {
    const original = window[name];
    window[name] = function () {
        try {
            return original.apply(this, arguments);
        } catch (e) {
            logError(e);
        }
    };
});

// Jika server mengirim lewat postMessage, contoh: { action: 'setSpeed', value: 25 }
window.addEventListener('message', ev => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    const name = d.action || d.type || d.fn || d.name;
    if (!API_NAMES.includes(name) || typeof window[name] !== 'function') return;
    const args = Array.isArray(d.args) ? d.args : [d.value !== undefined ? d.value : (d.state !== undefined ? d.state : d.data)];
    window[name].apply(window, args);
});

function installDebug() {
    const log = {};
    const messages = [];

    const panel = document.createElement('pre');
    panel.style.cssText = 'position:fixed;top:8px;left:8px;margin:0;padding:8px 10px;z-index:9999;' +
        'background:rgba(0,0,0,.78);color:#8ff0a4;font:12px/1.35 Consolas,monospace;border-radius:6px;' +
        'pointer-events:none;max-width:420px;white-space:pre-wrap';
    document.body.appendChild(panel);

    let queued = false;
    const render = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            const rows = API_NAMES.map(n => {
                const e = log[n];
                return e ? `${n.padEnd(18)} ${e.args.map(a => JSON.stringify(a)).join(', ')}  x${e.count}`
                         : `${n.padEnd(18)} (belum dipanggil)`;
            });
            const sound = !CONFIG.seatbeltSound ? 'nonaktif'
                : audioError ? audioError
                : audio ? (audio.paused ? 'siap (belum bunyi)' : 'BUNYI') : 'belum dimuat';
            panel.textContent = 'DEBUG\n' + rows.join('\n') +
                `\n\nsuara seatbelt: ${sound}\nURL: ${audioUrl}` +
                (messages.length ? '\n\nMESSAGE:\n' + messages.join('\n') : '') +
                (errors.length ? '\n\nERROR:\n' + errors.slice(-3).join('\n') : '');
        });
    };

    API_NAMES.forEach(name => {
        const wrapped = window[name];
        window[name] = function () {
            const args = Array.prototype.slice.call(arguments);
            const e = log[name] || (log[name] = { args: args, count: 0 });
            e.args = args;
            e.count++;
            render();
            return wrapped.apply(this, args);
        };
    });

    window.addEventListener('error', ev => { errors.push(ev.message); render(); });
    window.addEventListener('message', ev => {
        let text;
        try { text = JSON.stringify(ev.data); } catch (e) { text = String(ev.data); }
        messages.push(text.slice(0, 110));
        if (messages.length > 4) messages.shift();
        render();
    });
    setInterval(render, 1000);
    render();
}

/* ---------- Inisialisasi ---------- */

function init() {
    if (ready) return;

    el = {
        hud: document.getElementById('hud'),
        engine: document.getElementById('engine'),
        seatbelts: document.getElementById('seatbelts'),
        headlights: document.getElementById('headlights'),
        gearBox: document.getElementById('gearBox'),
        gear: document.getElementById('gear'),
        gearState: document.getElementById('gearState'),
        gearTrend: document.getElementById('gearTrend'),
        speed: document.getElementById('speed'),
        speedUnit: document.getElementById('speedUnit'),
        rpmNum: document.getElementById('rpmNum'),
        odometer: document.getElementById('odometer'),
        odoUnit: document.getElementById('odoUnit'),
        fuel: document.getElementById('fuel'),
        fuelRow: document.getElementById('fuelRow'),
        health: document.getElementById('health'),
        healthRow: document.getElementById('healthRow'),
        welName: document.getElementById('welName')
    };

    document.getElementById('brand').textContent = CONFIG.companyTag;
    document.getElementById('welTop').textContent = CONFIG.welcomeTop;

    rpmSegs = makeSegs(document.getElementById('rpmBar'), RPM_COUNT, rpmColor);
    spdSegs = makeSegs(document.getElementById('spdBar'), SPD_COUNT);
    fuelSegs = makeSegs(document.getElementById('fuelBar'), BAR_COUNT);
    healthSegs = makeSegs(document.getElementById('healthBar'), BAR_COUNT);

    fitWelcome();
    ensureAudio();

    ready = true;
    renderAll();      // menampilkan data yang sudah diterima sebelum halaman siap
    settle();

    if (CONFIG.debug || /[?&]debug\b/.test(location.search)) installDebug();
}

// Script ada di akhir body, jadi elemen sudah tersedia dan bisa langsung dipakai.
if (document.getElementById('hud')) {
    init();
} else {
    document.addEventListener('DOMContentLoaded', init);
}
