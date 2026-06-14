/* ============================================================
   SPACE FIGHTER - script.js
   Proyek Mandiri Grafika Komputer - Universitas Lampung
   ============================================================
   Struktur:
     1. AudioSystem       – Web Audio API, suara sintetis
     2. ParticleSystem    – Ledakan & efek partikel ringan
     3. StarField         – Background parallax bintang
     4. Player            – Pesawat pemain
     5. Bullet            – Peluru pemain & boss
     6. Enemy             – 3 tipe musuh
     7. Boss              – Boss setiap 100 poin
     8. PowerUp           – Rapid/Shield/Double shot
     9. CollisionSystem   – AABB detection efisien
    10. UISystem          – HUD canvas & DOM
    11. GameEngine        – Loop utama, orkestrasi
   ============================================================ */

'use strict';

/* ─────────────────────────────────────────────────────────────
   1. AUDIO SYSTEM
   Menggunakan Web Audio API untuk suara sintetis.
───────────────────────────────────────────────────────────── */
class AudioSystem {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this._init();
  }

  _init() {
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) {
      console.warn('Web Audio API tidak tersedia.');
    }
  }

  _resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  /** Buat oscilator sementara untuk menghasilkan suara */
  _play(type, freq, duration, gain = 0.3, detune = 0) {
    if (!this.enabled || !this.ctx) return;
    this._resume();
    try {
      const osc = this.ctx.createOscillator();
      const gainNode = this.ctx.createGain();
      osc.connect(gainNode);
      gainNode.connect(this.ctx.destination);
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      osc.detune.setValueAtTime(detune, this.ctx.currentTime);
      gainNode.gain.setValueAtTime(gain, this.ctx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
      osc.start(this.ctx.currentTime);
      osc.stop(this.ctx.currentTime + duration);
    } catch (e) { /* skip jika error */ }
  }

  laser() {
    this._play('sawtooth', 880, 0.08, 0.18);
    this._play('sine', 1200, 0.05, 0.1, -50);
  }

  doubleLaser() {
    this.laser();
    setTimeout(() => this._play('sawtooth', 660, 0.08, 0.15), 40);
  }

  explosion(size = 1) {
    const gain = Math.min(0.35, 0.12 * size);
    this._play('sawtooth', 80 / size, 0.3 * size, gain);
    this._play('square', 40 / size, 0.4 * size, gain * 0.7);
  }

  bossWarning() {
    // Efek peringatan boss: nada naik dramatis
    if (!this.enabled || !this.ctx) return;
    this._resume();
    [200, 300, 450, 600, 750].forEach((f, i) => {
      setTimeout(() => this._play('square', f, 0.15, 0.25), i * 120);
    });
  }

  powerUp() {
    [440, 550, 660, 880].forEach((f, i) => {
      setTimeout(() => this._play('sine', f, 0.12, 0.18), i * 60);
    });
  }

  hit() {
    this._play('square', 120, 0.15, 0.2);
  }

  bossShoot() {
    this._play('triangle', 200, 0.18, 0.22, 100);
  }
}


/* ─────────────────────────────────────────────────────────────
   2. PARTICLE SYSTEM
   Pool partikel sederhana untuk efek ledakan.
   Menggunakan object pool agar tidak membuat banyak GC pressure.
───────────────────────────────────────────────────────────── */
class ParticleSystem {
  constructor() {
    // Pool statis – maksimal 300 partikel aktif sekaligus
    this.pool = [];
    this.active = [];
    for (let i = 0; i < 300; i++) {
      this.pool.push({
        x: 0, y: 0, vx: 0, vy: 0,
        life: 0, maxLife: 0,
        size: 1, color: '#fff', alive: false
      });
    }
  }

  /** Ambil partikel dari pool */
  _get() {
    return this.pool.find(p => !p.alive) || null;
  }

  /** Spawning burst ledakan */
  burst(x, y, count, colors, speed = 3, life = 30) {
    for (let i = 0; i < count; i++) {
      const p = this._get();
      if (!p) break;
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.6);
      p.x = x; p.y = y;
      p.vx = Math.cos(angle) * spd;
      p.vy = Math.sin(angle) * spd;
      p.life = life + Math.random() * 10 | 0;
      p.maxLife = p.life;
      p.size = 1 + Math.random() * 3;
      p.color = colors[Math.random() * colors.length | 0];
      p.alive = true;
      this.active.push(p);
    }
  }

  update() {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.93;
      p.vy *= 0.93;
      p.life--;
      if (p.life <= 0) {
        p.alive = false;
        this.active.splice(i, 1);
      }
    }
  }

  draw(ctx) {
    for (const p of this.active) {
      const alpha = p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }
}


/* ─────────────────────────────────────────────────────────────
   3. STAR FIELD  – Background parallax dua lapisan
───────────────────────────────────────────────────────────── */
class StarField {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.layers = [
      this._makeLayer(80, 0.3, 0.7),   // Jauh – lambat
      this._makeLayer(40, 0.9, 1.2),   // Dekat – cepat
    ];
  }

  _makeLayer(count, speed, brightness) {
    const stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        r: Math.random() * 1.4 + 0.3,
        speed,
        brightness
      });
    }
    return stars;
  }

  resize(w, h) { this.w = w; this.h = h; }

  update() {
    for (const layer of this.layers) {
      for (const s of layer) {
        s.y += s.speed;
        if (s.y > this.h) {
          s.y = 0;
          s.x = Math.random() * this.w;
        }
      }
    }
  }

  draw(ctx) {
    for (const layer of this.layers) {
      for (const s of layer) {
        const b = s.brightness;
        ctx.fillStyle = `rgba(180,210,255,${b * 0.85})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}


/* ─────────────────────────────────────────────────────────────
   4. PLAYER  – Pesawat pemain
───────────────────────────────────────────────────────────── */
class Player {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.w = 36;
    this.h = 48;
    this.speed = 5;
    this.hp = 100;
    this.maxHp = 100;
    this.tilt = 0;           // Rotasi visual saat bergerak
    this.thrustAnim = 0;     // Animasi thruster
    this.invincible = 0;     // Frame invincibility setelah terkena
    this.shieldTimer = 0;    // Durasi shield power-up
    this.rapidTimer = 0;     // Durasi rapid fire
    this.doubleTimer = 0;    // Durasi double shot
    this.flashTimer = 0;     // Flash saat kena damage
  }

  update(keys, W, H) {
    const spd = this.speed;
    let dx = 0, dy = 0;

    if (keys['ArrowLeft'] || keys['a'] || keys['A'])  dx -= spd;
    if (keys['ArrowRight'] || keys['d'] || keys['D']) dx += spd;
    if (keys['ArrowUp'] || keys['w'] || keys['W'])    dy -= spd;
    if (keys['ArrowDown'] || keys['s'] || keys['S'])  dy += spd;

    // Normalise diagonal movement
    if (dx !== 0 && dy !== 0) { dx *= 0.707; dy *= 0.707; }

    this.x = Math.max(this.w / 2, Math.min(W - this.w / 2, this.x + dx));
    this.y = Math.max(this.h / 2, Math.min(H - this.h / 2, this.y + dy));

    // Tilt visual
    this.tilt += (dx * 0.04 - this.tilt) * 0.2;

    // Timers
    this.thrustAnim = (this.thrustAnim + 0.3) % (Math.PI * 2);
    if (this.invincible > 0) this.invincible--;
    if (this.shieldTimer > 0) this.shieldTimer--;
    if (this.rapidTimer > 0)  this.rapidTimer--;
    if (this.doubleTimer > 0) this.doubleTimer--;
    if (this.flashTimer > 0)  this.flashTimer--;
  }

  takeDamage(amount) {
    if (this.invincible > 0) return false;
    if (this.shieldTimer > 0) {
      this.invincible = 40;
      return false; // Shield menyerap
    }
    this.hp -= amount;
    this.invincible = 50;
    this.flashTimer = 12;
    return true;
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.tilt);

    const t = this.thrustAnim;

    // Flash effect saat terkena
    if (this.flashTimer > 0 && (this.flashTimer % 4 < 2)) {
      ctx.globalAlpha = 0.4;
    }

    // === THRUSTER / ENGINE GLOW ===
    // Thruster kiri
    const thrLen = 14 + Math.sin(t) * 6;
    ctx.beginPath();
    ctx.moveTo(-10, 18);
    ctx.lineTo(-10 + 4, 18 + thrLen);
    ctx.lineTo(-10 - 4, 18 + thrLen);
    ctx.closePath();
    const grad1 = ctx.createLinearGradient(0, 18, 0, 18 + thrLen);
    grad1.addColorStop(0, 'rgba(0,180,255,0.9)');
    grad1.addColorStop(1, 'rgba(0,80,255,0)');
    ctx.fillStyle = grad1;
    ctx.fill();

    // Thruster kanan
    ctx.beginPath();
    ctx.moveTo(10, 18);
    ctx.lineTo(10 + 4, 18 + thrLen);
    ctx.lineTo(10 - 4, 18 + thrLen);
    ctx.closePath();
    ctx.fillStyle = grad1;
    ctx.fill();

    // === BADAN UTAMA ===
    // Tubuh pesawat – segitiga pusat
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(14, 16);
    ctx.lineTo(0, 10);
    ctx.lineTo(-14, 16);
    ctx.closePath();
    ctx.fillStyle = '#0a2a50';
    ctx.fill();
    ctx.strokeStyle = '#00aaff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Garis aksen badan
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.lineTo(0, 12);
    ctx.strokeStyle = 'rgba(0,212,255,0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Sayap kiri
    ctx.beginPath();
    ctx.moveTo(-14, 10);
    ctx.lineTo(-26, 20);
    ctx.lineTo(-20, 4);
    ctx.lineTo(-8, 2);
    ctx.closePath();
    ctx.fillStyle = '#0d3366';
    ctx.fill();
    ctx.strokeStyle = '#0088dd';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Sayap kanan
    ctx.beginPath();
    ctx.moveTo(14, 10);
    ctx.lineTo(26, 20);
    ctx.lineTo(20, 4);
    ctx.lineTo(8, 2);
    ctx.closePath();
    ctx.fillStyle = '#0d3366';
    ctx.fill();
    ctx.strokeStyle = '#0088dd';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Cockpit glow
    ctx.beginPath();
    ctx.ellipse(0, -8, 5, 8, 0, 0, Math.PI * 2);
    const cgGrad = ctx.createRadialGradient(0, -8, 0, 0, -8, 8);
    cgGrad.addColorStop(0, 'rgba(120,220,255,0.9)');
    cgGrad.addColorStop(1, 'rgba(0,100,200,0.2)');
    ctx.fillStyle = cgGrad;
    ctx.fill();

    // Engine glow (bawah)
    ctx.beginPath();
    ctx.arc(-10, 18, 4, 0, Math.PI * 2);
    ctx.arc(10, 18, 4, 0, Math.PI * 2);
    const eGrad = ctx.createRadialGradient(0, 18, 0, 0, 18, 8);
    eGrad.addColorStop(0, 'rgba(0,180,255,0.9)');
    eGrad.addColorStop(1, 'rgba(0,80,255,0)');
    ctx.fillStyle = eGrad;
    ctx.fill();

    // === SHIELD RING ===
    if (this.shieldTimer > 0) {
      const alpha = Math.min(1, this.shieldTimer / 30) * 0.7;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.strokeStyle = '#00ffcc';
      ctx.lineWidth = 2.5;
      ctx.shadowBlur = 12;
      ctx.shadowColor = '#00ffcc';
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /** Bounding box untuk collision detection */
  getBounds() {
    return { x: this.x - 14, y: this.y - 22, w: 28, h: 40 };
  }
}


/* ─────────────────────────────────────────────────────────────
   5. BULLET  – Peluru pemain & boss
───────────────────────────────────────────────────────────── */
class Bullet {
  constructor(x, y, vy, isEnemy = false, color = '#00d4ff') {
    this.x = x;
    this.y = y;
    this.vy = vy;
    this.isEnemy = isEnemy;
    this.color = color;
    this.w = isEnemy ? 6 : 4;
    this.h = isEnemy ? 14 : 18;
    this.alive = true;
  }

  update() {
    this.y += this.vy;
  }

  draw(ctx) {
    ctx.save();
    // Glow effect
    ctx.shadowBlur = 10;
    ctx.shadowColor = this.color;
    // Badan peluru
    const grad = ctx.createLinearGradient(this.x, this.y - this.h / 2, this.x, this.y + this.h / 2);
    grad.addColorStop(0, this.color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(this.x - this.w / 2, this.y - this.h / 2, this.w, this.h);
    // Inti terang
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(this.x - 1, this.y - this.h / 2, 2, this.h * 0.4);
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  getBounds() {
    return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h };
  }
}


/* ─────────────────────────────────────────────────────────────
   6. ENEMY  – 3 tipe musuh
───────────────────────────────────────────────────────────── */
const ENEMY_TYPES = {
  SCOUT: {
    id: 'SCOUT', w: 22, h: 22, hp: 1, speed: 3.2, score: 10,
    color: '#ff6622', accent: '#ffaa44', size: 'small'
  },
  FIGHTER: {
    id: 'FIGHTER', w: 34, h: 32, hp: 3, speed: 1.8, score: 25,
    color: '#cc22ff', accent: '#ee88ff', size: 'medium'
  },
  CRUISER: {
    id: 'CRUISER', w: 52, h: 46, hp: 8, speed: 0.9, score: 60,
    color: '#22ff88', accent: '#66ffaa', size: 'large'
  }
};

class Enemy {
  constructor(type, x, y, level = 1) {
    const def = ENEMY_TYPES[type];
    Object.assign(this, def);
    this.x = x;
    this.y = y;
    this.maxHp = def.hp + Math.floor(level * 0.5);
    this.hp = this.maxHp;
    this.speed += level * 0.08;
    this.alive = true;
    this.animT = Math.random() * Math.PI * 2;
    this.wobbleX = (Math.random() - 0.5) * 1.2; // Gerakan zig-zag
  }

  update(W) {
    this.y += this.speed;
    this.x += Math.sin(this.animT) * this.wobbleX;
    this.animT += 0.04;
    // Pantul di tepi canvas
    if (this.x < this.w / 2) this.x = this.w / 2;
    if (this.x > W - this.w / 2) this.x = W - this.w / 2;
  }

  draw(ctx) {
    const { x, y, w, h, color, accent, id, hp, maxHp } = this;
    ctx.save();
    ctx.translate(x, y);

    if (id === 'SCOUT') {
      // Bentuk berlian kecil cepat
      ctx.beginPath();
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(w / 2, 0);
      ctx.lineTo(0, h / 2);
      ctx.lineTo(-w / 2, 0);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // Inti
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();

    } else if (id === 'FIGHTER') {
      // Bentuk segitiga menukik
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(-w / 2, -h / 2);
      ctx.lineTo(-w / 6, -h / 6);
      ctx.lineTo(0, -h / 3);
      ctx.lineTo(w / 6, -h / 6);
      ctx.lineTo(w / 2, -h / 2);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Mata merah
      ctx.beginPath();
      ctx.arc(-6, 0, 3, 0, Math.PI * 2);
      ctx.arc(6, 0, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ff4466';
      ctx.fill();

    } else if (id === 'CRUISER') {
      // Bentuk hexagon besar
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
        const rx = Math.cos(a) * w / 2;
        const ry = Math.sin(a) * h / 2;
        i === 0 ? ctx.moveTo(rx, ry) : ctx.lineTo(rx, ry);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      // Inner ring
      ctx.beginPath();
      ctx.arc(0, 0, w / 4, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // HP bar di atas musuh (hanya jika hp > 1)
    if (maxHp > 1) {
      const bw = w * 0.9;
      const bx = -bw / 2;
      const by = -h / 2 - 8;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(bx, by, bw, 4);
      ctx.fillStyle = hp / maxHp > 0.5 ? '#00ff88' : '#ff4466';
      ctx.fillRect(bx, by, bw * (hp / maxHp), 4);
    }

    ctx.restore();
  }

  getBounds() {
    return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h };
  }
}


/* ─────────────────────────────────────────────────────────────
   7. BOSS  – Muncul setiap 100 poin
───────────────────────────────────────────────────────────── */
class Boss {
  constructor(W, level) {
    this.w = 110;
    this.h = 90;
    this.x = W / 2;
    this.y = -this.h;
    this.targetY = 110;
    this.hp = 50 + level * 20;
    this.maxHp = this.hp;
    this.alive = true;
    this.phase = 'enter'; // enter → battle
    this.animT = 0;
    this.shootCooldown = 0;
    this.shootInterval = Math.max(40, 90 - level * 5);
    this.moveDir = 1;
    this.W = W;
    this.bullets = [];
    this.score = 200 + level * 50;
    // Warna sesuai level
    this.color = ['#ff2255', '#ff8800', '#aa00ff', '#00ff44'][Math.min(level - 1, 3)];
    this.accent = ['#ff88aa', '#ffcc44', '#dd88ff', '#88ffaa'][Math.min(level - 1, 3)];
  }

  update(playerX) {
    this.animT += 0.03;
    if (this.phase === 'enter') {
      this.y += 2;
      if (this.y >= this.targetY) {
        this.y = this.targetY;
        this.phase = 'battle';
      }
      return;
    }
    // Bergerak horizontal
    this.x += Math.sin(this.animT * 0.8) * 2.5;
    this.x = Math.max(this.w / 2, Math.min(this.W - this.w / 2, this.x));

    // Tembak
    this.shootCooldown--;
    if (this.shootCooldown <= 0) {
      this._shoot(playerX);
      this.shootCooldown = this.shootInterval;
    }
    // Update peluru boss
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      this.bullets[i].update();
      if (this.bullets[i].y > 800) this.bullets.splice(i, 1);
    }
  }

  _shoot(playerX) {
    // Tembak ke arah player (spread 3 arah)
    const angles = [-0.3, 0, 0.3];
    for (const a of angles) {
      const spd = 4;
      const b = new Bullet(this.x, this.y + this.h / 2, spd * Math.cos(a), true, this.color);
      b.vx = spd * Math.sin(a);
      b.vy = spd * Math.cos(a);
      this.bullets.push(b);
    }
  }

  draw(ctx) {
    const { x, y, w, h, color, accent, hp, maxHp } = this;
    ctx.save();
    ctx.translate(x, y);

    // Aura glow
    const aura = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.9);
    aura.addColorStop(0, `${color}22`);
    aura.addColorStop(1, 'transparent');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.ellipse(0, 0, w * 0.9, h * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Badan utama – shape asimetris kompleks
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.lineTo(w / 3, -h / 4);
    ctx.lineTo(w / 2, h / 6);
    ctx.lineTo(w / 3, h / 2);
    ctx.lineTo(0, h / 3);
    ctx.lineTo(-w / 3, h / 2);
    ctx.lineTo(-w / 2, h / 6);
    ctx.lineTo(-w / 3, -h / 4);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Sayap besar
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 6);
    ctx.lineTo(w * 0.85, h / 3);
    ctx.lineTo(w * 0.7, -h / 6);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-w / 2, h / 6);
    ctx.lineTo(-w * 0.85, h / 3);
    ctx.lineTo(-w * 0.7, -h / 6);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke();

    // Cockpit besar berkilau
    const cg = ctx.createRadialGradient(0, -h / 6, 0, 0, -h / 6, 22);
    cg.addColorStop(0, '#ffffff');
    cg.addColorStop(0.3, accent);
    cg.addColorStop(1, 'transparent');
    ctx.beginPath();
    ctx.ellipse(0, -h / 6, 16, 12, 0, 0, Math.PI * 2);
    ctx.fillStyle = cg;
    ctx.fill();

    // Pola badan
    ctx.beginPath();
    ctx.moveTo(0, -h / 2 + 10);
    ctx.lineTo(0, h / 3);
    ctx.strokeStyle = `rgba(255,255,255,0.25)`;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Canon kiri & kanan
    [[-20, h / 4], [20, h / 4]].forEach(([cx, cy]) => {
      ctx.fillStyle = '#222';
      ctx.fillRect(cx - 4, cy, 8, 18);
      ctx.fillStyle = accent;
      ctx.fillRect(cx - 2, cy + 14, 4, 5);
    });

    // HP BAR boss – besar di atas
    const bw = w * 1.1;
    const bx = -bw / 2;
    const by = -h / 2 - 16;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, 12);
    const hpRatio = hp / maxHp;
    const hpColor = hpRatio > 0.6 ? '#00ff88' : hpRatio > 0.3 ? '#ffcc00' : '#ff4466';
    ctx.fillStyle = hpColor;
    ctx.fillRect(bx, by, bw * hpRatio, 10);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 1, by - 1, bw + 2, 12);
    // Label BOSS
    ctx.font = 'bold 9px Courier New';
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText('BOSS', 0, by - 4);

    ctx.restore();

    // Render peluru boss
    for (const b of this.bullets) b.draw(ctx);
  }

  getBounds() {
    return { x: this.x - this.w / 2 + 10, y: this.y - this.h / 2 + 10, w: this.w - 20, h: this.h - 20 };
  }
}


/* ─────────────────────────────────────────────────────────────
   8. POWER UP  – Item yang jatuh dari musuh
───────────────────────────────────────────────────────────── */
const PU_TYPES = {
  RAPID:  { id: 'RAPID',  color: '#ffdd00', label: 'RAPID',   icon: '⚡', duration: 360 },
  SHIELD: { id: 'SHIELD', color: '#00ffcc', label: 'SHIELD',  icon: '🛡', duration: 300 },
  DOUBLE: { id: 'DOUBLE', color: '#ff66ff', label: 'DOUBLE',  icon: '×2', duration: 300 },
};

class PowerUp {
  constructor(x, y, type) {
    this.x = x; this.y = y;
    Object.assign(this, PU_TYPES[type]);
    this.w = 22; this.h = 22;
    this.vy = 1.2;
    this.alive = true;
    this.animT = 0;
  }

  update() {
    this.y += this.vy;
    this.animT += 0.06;
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y + Math.sin(this.animT) * 4);
    const pulse = 0.85 + Math.sin(this.animT * 2) * 0.15;
    ctx.scale(pulse, pulse);
    // Outer ring
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 2;
    ctx.shadowBlur = 12;
    ctx.shadowColor = this.color;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Inner fill
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = `${this.color}33`;
    ctx.fill();
    // Label
    ctx.font = 'bold 7px Courier New';
    ctx.fillStyle = this.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.label, 0, 0);
    ctx.restore();
  }

  getBounds() {
    return { x: this.x - 13, y: this.y - 13, w: 26, h: 26 };
  }
}


/* ─────────────────────────────────────────────────────────────
   9. COLLISION SYSTEM  – AABB axis-aligned bounding box
───────────────────────────────────────────────────────────── */
const CollisionSystem = {
  /** True jika dua AABB bertumpuk */
  check(a, b) {
    return (
      a.x < b.x + b.w &&
      a.x + a.w > b.x &&
      a.y < b.y + b.h &&
      a.y + a.h > b.y
    );
  }
};


/* ─────────────────────────────────────────────────────────────
   10. UI SYSTEM  – HUD canvas overlay
───────────────────────────────────────────────────────────── */
class UISystem {
  constructor() {
    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeTimer = 0;
  }

  screenShake(intensity = 8, frames = 16) {
    this.shakeTimer = frames;
    this._intensity = intensity;
  }

  applyShake(ctx) {
    if (this.shakeTimer > 0) {
      this.shakeX = (Math.random() - 0.5) * this._intensity;
      this.shakeY = (Math.random() - 0.5) * this._intensity;
      this.shakeTimer--;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
    ctx.translate(this.shakeX, this.shakeY);
  }

  /** Gambar HUD di canvas */
  drawHUD(ctx, player, score, highScore, level, W, H, bossActive) {
    const pad = 14;

    // ─── HP Bar ───
    const hpW = 160;
    const hpH = 12;
    const hpX = pad;
    const hpY = pad;
    // Background bar
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(hpX - 2, hpY - 2, hpW + 4, hpH + 4);
    // HP fill
    const hpRatio = Math.max(0, player.hp / player.maxHp);
    const hpColor = hpRatio > 0.5 ? '#00ff88' : hpRatio > 0.25 ? '#ffcc00' : '#ff4466';
    ctx.fillStyle = hpColor;
    ctx.fillRect(hpX, hpY, hpW * hpRatio, hpH);
    // Border
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(hpX - 2, hpY - 2, hpW + 4, hpH + 4);
    // Label HP
    ctx.font = '9px Courier New';
    ctx.fillStyle = '#aaccee';
    ctx.textAlign = 'left';
    ctx.fillText(`HP  ${player.hp}/${player.maxHp}`, hpX, hpY + hpH + 11);

    // ─── Score ───
    ctx.textAlign = 'right';
    ctx.font = 'bold 22px Courier New';
    ctx.fillStyle = '#ffd700';
    ctx.fillText(String(score).padStart(6, '0'), W - pad, pad + 18);
    ctx.font = '9px Courier New';
    ctx.fillStyle = '#6080a0';
    ctx.fillText('SCORE', W - pad, pad + 6);

    // High score
    ctx.font = '11px Courier New';
    ctx.fillStyle = '#6080a0';
    ctx.fillText(`BEST ${String(highScore).padStart(6, '0')}`, W - pad, pad + 36);

    // ─── Level ───
    ctx.textAlign = 'center';
    ctx.font = 'bold 10px Courier New';
    ctx.fillStyle = '#00d4ff';
    ctx.fillText(`LV ${level}`, W / 2, pad + 12);

    // ─── Active power ups ───
    let puX = pad;
    const puY = H - pad - 22;
    if (player.rapidTimer > 0)  { this._drawPuBadge(ctx, puX, puY, 'RAPID',  '#ffdd00', player.rapidTimer);  puX += 72; }
    if (player.shieldTimer > 0) { this._drawPuBadge(ctx, puX, puY, 'SHIELD', '#00ffcc', player.shieldTimer); puX += 72; }
    if (player.doubleTimer > 0) { this._drawPuBadge(ctx, puX, puY, 'DOUBLE', '#ff66ff', player.doubleTimer); puX += 72; }

    // ─── Boss warning text ───
    if (bossActive) {
      ctx.textAlign = 'center';
      ctx.font = 'bold 12px Courier New';
      ctx.fillStyle = `rgba(255,68,102,${0.6 + Math.sin(Date.now() * 0.008) * 0.4})`;
      ctx.fillText('⚠ BOSS BATTLE ⚠', W / 2, H - 16);
    }
  }

  _drawPuBadge(ctx, x, y, label, color, timer) {
    const bw = 66;
    ctx.fillStyle = `${color}22`;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, 22, 3);
    ctx.fill();
    ctx.stroke();
    ctx.font = 'bold 8px Courier New';
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(label, x + 5, y + 10);
    // Timer bar
    const ratio = timer / 360;
    ctx.fillStyle = color;
    ctx.fillRect(x + 5, y + 14, (bw - 10) * Math.min(1, ratio), 4);
  }
}


/* ─────────────────────────────────────────────────────────────
   11. GAME ENGINE  – Loop utama & orkestrasi
───────────────────────────────────────────────────────────── */
class GameEngine {
  constructor() {
    // === Canvas setup ===
    this.canvas = document.getElementById('gameCanvas');
    this.ctx    = this.canvas.getContext('2d');
    this._resize();
    window.addEventListener('resize', () => this._resize());

    // === Systems ===
    this.audio     = new AudioSystem();
    this.particles = new ParticleSystem();
    this.stars     = new StarField(this.W, this.H);
    this.ui        = new UISystem();

    // === State ===
    this.state = 'menu'; // menu | playing | paused | gameover
    this.score = 0;
    this.highScore = parseInt(localStorage.getItem('spaceHighScore') || '0', 10);
    this.level = 1;

    // === Game objects ===
    this.player   = null;
    this.enemies  = [];
    this.bullets  = [];
    this.powerUps = [];
    this.boss     = null;

    // === Timers & flags ===
    this.enemyTimer    = 0;
    this.spawnInterval = 80;
    this.bossThreshold = 100;
    this.bossWarned    = false;
    this.lastTime      = 0;
    this.raf           = null;

    // === Input ===
    this.keys = {};
    this.shootCooldown = 0;
    this._bindInput();

    // === DOM UI ===
    this._bindDomUI();

    // Update high score pada main menu
    document.getElementById('menuHighScore').textContent = this.highScore;

    // Start loop
    this.raf = requestAnimationFrame(t => this._loop(t));
  }

  /* ── Canvas sizing ── */
  _resize() {
    // Maintain 3:4 aspect ratio, max 540×720 pada desktop
    const ratio = 3 / 4;
    const maxW = Math.min(window.innerWidth, 560);
    const maxH = Math.min(window.innerHeight, 750);
    let W = maxW, H = maxW / ratio;
    if (H > maxH) { H = maxH; W = H * ratio; }
    this.W = Math.floor(W);
    this.H = Math.floor(H);
    this.canvas.width  = this.W;
    this.canvas.height = this.H;
    if (this.stars) this.stars.resize(this.W, this.H);
  }

  /* ── Input ── */
  _bindInput() {
    window.addEventListener('keydown', e => {
      this.keys[e.key] = true;
      if (e.key === ' ') e.preventDefault();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') this._togglePause();
    });
    window.addEventListener('keyup', e => { this.keys[e.key] = false; });
  }

  /* ── DOM Buttons ── */
  _bindDomUI() {
    document.getElementById('btnStart').addEventListener('click', () => this._startGame());
    document.getElementById('btnSoundMenu').addEventListener('click', () => this._toggleSound('btnSoundMenu'));
    document.getElementById('btnResume').addEventListener('click', () => this._togglePause());
    document.getElementById('btnSoundPause').addEventListener('click', () => this._toggleSound('btnSoundPause'));
    document.getElementById('btnRestart').addEventListener('click', () => this._startGame());
    document.getElementById('btnPlayAgain').addEventListener('click', () => this._startGame());
  }

  _togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this._showOverlay('pauseOverlay');
    } else if (this.state === 'paused') {
      this.state = 'playing';
      this._hideOverlay('pauseOverlay');
    }
  }

  _toggleSound(btnId) {
    const on = this.audio.toggle();
    document.getElementById(btnId).textContent = on ? '🔊 SOUND ON' : '🔇 SOUND OFF';
    // Sinkronkan kedua tombol suara
    ['btnSoundMenu', 'btnSoundPause'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = on ? '🔊 SOUND ON' : '🔇 SOUND OFF';
    });
  }

  _showOverlay(id) {
    document.querySelectorAll('.overlay').forEach(el => el.classList.add('hidden'));
    document.getElementById(id).classList.remove('hidden');
  }

  _hideOverlay(id) {
    document.getElementById(id).classList.add('hidden');
  }

  /* ── Start / Reset ── */
  _startGame() {
    // Aktifkan AudioContext (diperlukan setelah user gesture)
    if (this.audio.ctx && this.audio.ctx.state === 'suspended') this.audio.ctx.resume();

    this.score  = 0;
    this.level  = 1;
    this.enemies  = [];
    this.bullets  = [];
    this.powerUps = [];
    this.boss     = null;
    this.particles.active = [];
    this.enemyTimer    = 0;
    this.spawnInterval = 80;
    this.bossThreshold = 100;
    this.bossWarned    = false;
    this.shootCooldown = 0;

    this.player = new Player(this.W / 2, this.H - 80);
    this.state  = 'playing';

    document.querySelectorAll('.overlay').forEach(el => el.classList.add('hidden'));
  }

  /* ── Game Over ── */
  _gameOver() {
    this.state = 'gameover';
    if (this.score > this.highScore) {
      this.highScore = this.score;
      localStorage.setItem('spaceHighScore', this.highScore);
    }
    document.getElementById('goScore').textContent    = this.score;
    document.getElementById('goHighScore').textContent = this.highScore;
    this._showOverlay('gameoverOverlay');
  }

  /* ── Spawning ── */
  _spawnEnemy() {
    const r = Math.random();
    let type;
    if (this.level >= 3 && r < 0.12)       type = 'CRUISER';
    else if (r < 0.12 + this.level * 0.04) type = 'CRUISER';
    else if (r < 0.4)                       type = 'FIGHTER';
    else                                    type = 'SCOUT';

    const x = 30 + Math.random() * (this.W - 60);
    this.enemies.push(new Enemy(type, x, -40, this.level));
  }

  _spawnBoss() {
    this.boss = new Boss(this.W, this.level);
    this.audio.bossWarning();
    this.ui.screenShake(10, 25);
  }

  /* ── Shooting ── */
  _playerShoot() {
    const p = this.player;
    const rapid = p.rapidTimer > 0;
    const interval = rapid ? 8 : 18;
    if (this.shootCooldown > 0) return;
    this.shootCooldown = interval;

    if (p.doubleTimer > 0) {
      this.bullets.push(new Bullet(p.x - 10, p.y - 20, -14, false, '#00d4ff'));
      this.bullets.push(new Bullet(p.x + 10, p.y - 20, -14, false, '#00d4ff'));
      this.audio.doubleLaser();
    } else {
      this.bullets.push(new Bullet(p.x, p.y - 24, -14, false, '#00d4ff'));
      this.audio.laser();
    }
  }

  /* ── Main update ── */
  _update() {
    const p = this.player;
    const { W, H } = this;

    // Cooldowns
    if (this.shootCooldown > 0) this.shootCooldown--;

    // Player input
    p.update(this.keys, W, H);
    if (this.keys[' ']) this._playerShoot();

    // Stars
    this.stars.update();

    // Level progression – setiap 50 poin
    const newLevel = 1 + Math.floor(this.score / 50);
    if (newLevel > this.level) {
      this.level = newLevel;
      this.spawnInterval = Math.max(30, 80 - this.level * 4);
    }

    // Boss check
    if (!this.boss && !this.bossWarned && this.score >= this.bossThreshold) {
      this.bossWarned = true;
      this._spawnBoss();
    }

    // Enemy spawn (hanya jika tidak ada boss)
    if (!this.boss) {
      this.enemyTimer++;
      if (this.enemyTimer >= this.spawnInterval) {
        this.enemyTimer = 0;
        const count = 1 + Math.floor(this.level / 3);
        for (let i = 0; i < count; i++) this._spawnEnemy();
      }
    }

    // Update enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.update(W);
      if (e.y > H + 60) { this.enemies.splice(i, 1); continue; }

      // Collision: musuh vs player
      if (CollisionSystem.check(e.getBounds(), p.getBounds())) {
        const damaged = p.takeDamage(15);
        if (damaged) {
          this.audio.hit();
          this.ui.screenShake(6, 10);
        }
        this.particles.burst(e.x, e.y, 12, ['#ff6622', '#ffaa44', '#fff'], 4, 25);
        this.enemies.splice(i, 1);
        continue;
      }
    }

    // Update bullets pemain
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.update();
      if (b.y < -20) { this.bullets.splice(i, 1); continue; }

      let hit = false;
      // Cek ke boss
      if (this.boss && this.boss.phase === 'battle') {
        if (CollisionSystem.check(b.getBounds(), this.boss.getBounds())) {
          this.boss.hp--;
          this.audio.hit();
          this.particles.burst(b.x, b.y, 4, [this.boss.accent, '#fff'], 2, 15);
          this.bullets.splice(i, 1);
          hit = true;
          if (this.boss.hp <= 0) this._killBoss();
        }
      }
      if (hit) continue;

      // Cek ke musuh
      for (let j = this.enemies.length - 1; j >= 0; j--) {
        const e = this.enemies[j];
        if (CollisionSystem.check(b.getBounds(), e.getBounds())) {
          e.hp--;
          this.particles.burst(b.x, b.y, 3, [e.accent, '#fff'], 2, 12);
          this.bullets.splice(i, 1);
          if (e.hp <= 0) {
            this.score += e.score;
            this.audio.explosion(1);
            this.particles.burst(e.x, e.y, 20, [e.color, e.accent, '#fff', '#ffdd00'], 5, 35);
            this._trySpawnPowerUp(e.x, e.y);
            this.enemies.splice(j, 1);
          }
          hit = true;
          break;
        }
      }
    }

    // Update boss
    if (this.boss) {
      this.boss.update(p.x);
      // Boss bullets vs player
      for (let i = this.boss.bullets.length - 1; i >= 0; i--) {
        const b = this.boss.bullets[i];
        // Update position dengan vx
        b.x += (b.vx || 0);
        if (CollisionSystem.check(b.getBounds(), p.getBounds())) {
          const dmg = p.takeDamage(20);
          if (dmg) {
            this.audio.hit();
            this.ui.screenShake(8, 12);
          }
          this.boss.bullets.splice(i, 1);
        }
      }
    }

    // Update power ups
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      const pu = this.powerUps[i];
      pu.update();
      if (pu.y > H + 30) { this.powerUps.splice(i, 1); continue; }
      if (CollisionSystem.check(pu.getBounds(), p.getBounds())) {
        this._applyPowerUp(pu);
        this.powerUps.splice(i, 1);
      }
    }

    // Update partikel
    this.particles.update();

    // Check game over
    if (p.hp <= 0) {
      this.audio.explosion(3);
      this.ui.screenShake(15, 30);
      this.particles.burst(p.x, p.y, 50, ['#00d4ff', '#ffffff', '#0088ff'], 7, 50);
      setTimeout(() => this._gameOver(), 700);
      this.state = 'dying';
    }
  }

  _killBoss() {
    const b = this.boss;
    this.score += b.score;
    this.audio.explosion(3);
    this.ui.screenShake(14, 30);
    // Banyak partikel ledakan besar
    for (let i = 0; i < 5; i++) {
      setTimeout(() => {
        const ox = (Math.random() - 0.5) * b.w;
        const oy = (Math.random() - 0.5) * b.h;
        this.particles.burst(b.x + ox, b.y + oy, 30,
          [b.color, b.accent, '#fff', '#ffdd00'], 6, 45);
      }, i * 120);
    }
    this.boss = null;
    this.bossThreshold += 100;
    this.bossWarned = false;
  }

  _trySpawnPowerUp(x, y) {
    if (Math.random() > 0.18) return; // 18% chance
    const types = ['RAPID', 'SHIELD', 'DOUBLE'];
    const type  = types[Math.random() * types.length | 0];
    this.powerUps.push(new PowerUp(x, y, type));
  }

  _applyPowerUp(pu) {
    this.audio.powerUp();
    if (pu.id === 'RAPID')  this.player.rapidTimer  = pu.duration;
    if (pu.id === 'SHIELD') this.player.shieldTimer = pu.duration;
    if (pu.id === 'DOUBLE') this.player.doubleTimer = pu.duration;
  }

  /* ── Draw ── */
  _draw() {
    const ctx = this.ctx;
    const { W, H } = this;

    ctx.clearRect(0, 0, W, H);

    // Background deep space
    ctx.fillStyle = '#000008';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    this.ui.applyShake(ctx);

    // Stars
    this.stars.draw(ctx);

    if (this.state === 'playing' || this.state === 'paused' || this.state === 'dying') {
      // Power ups
      for (const pu of this.powerUps) pu.draw(ctx);

      // Enemies
      for (const e of this.enemies) e.draw(ctx);

      // Boss
      if (this.boss) this.boss.draw(ctx);

      // Player bullets
      for (const b of this.bullets) b.draw(ctx);

      // Player
      if (this.state !== 'dying') this.player.draw(ctx);

      // Particles
      this.particles.draw(ctx);

      // HUD
      this.ui.drawHUD(ctx, this.player, this.score, this.highScore,
                       this.level, W, H, !!this.boss);
    }

    ctx.restore();
  }

  /* ── Main loop ── */
  _loop(timestamp) {
    this.raf = requestAnimationFrame(t => this._loop(t));

    if (this.state === 'playing' || this.state === 'dying') {
      this._update();
    }
    this._draw();
  }
}


/* ─────────────────────────────────────────────────────────────
   INIT – Jalankan setelah DOM siap
───────────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', () => {
  window.game = new GameEngine();
});
