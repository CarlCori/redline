// S4.2: вызовы города — шаблоны по кругу.

export const CHALLENGE_TOTAL = 8
export const GAP_MS = 15_000
export const STREAK_KEY = 'redline.streak'
export const ESCAPE_PLAT_Y = 6.0 // 2-я площадка: RISE*2 этаж

export const CHALLENGES = [
  { id: 'tall', title: 'Верхняя точка города', sec: 90 },
  { id: 'zips', title: '3 зипа подряд без приземления', sec: 90 },
  { id: 'roofs', title: '5 разных крыш за 60 с', sec: 60 },
  { id: 'height', title: 'Поднимись на 40 м за 20 с', sec: 20 },
  { id: 'escapes', title: 'Залезь на 2-й этаж пожарки', sec: 60 },
  { id: 'air', title: 'Не касайся земли 20 с', sec: 20 },
  { id: 'cps', title: '2 чекпоинта подряд', sec: 90 },
  { id: 'slide', title: 'С горки: разгон 18 м/с', sec: 60 }
]

export class Challenges {
  constructor(world, store) {
    this.world = world
    this.store = store || null
    this.active = null
    this.done = 0
    this.nextAt = 4000
    this.streak = 0
    this.airT = 0
    this.zipRun = 0
    this.cpCount = 0
    this.roofSeen = new Set()
    this._zipSeen = false
    this.onStart = null
    this.onWin = null
    this.onFail = null
  }

  loadStreak() {
    let n = 0
    try {
      if (this.store) n = Math.floor(Number(this.store.getItem(STREAK_KEY))) || 0
    } catch (e) {}
    if (!Number.isFinite(n) || n < 0) n = 0
    this.streak = n
    return n
  }

  saveStreak() {
    try {
      if (this.store) this.store.setItem(STREAK_KEY, String(this.streak))
    } catch (e) {}
  }

  idle(session) {
    if (!session) return false
    if (session.runOn || session.finished) return false
    const w = session.world || this.world
    const r = session.route || (w && w.route) || (this.world && this.world.route)
    return r !== 'obby' && r !== 'obby2'
  }

  tick(now, session) {
    if (this.active) this._check(now)
    if (!this.idle(session)) return null
    if (this.active) return null
    if (now < this.nextAt) return null
    const def = CHALLENGES[this.done % CHALLENGE_TOTAL]
    this.done += 1
    if (!def) { this.nextAt = now + 1000; return null }
    const ch = { id: def.id, title: def.title, sec: def.sec, t0: now }
    this.active = ch
    this.init()
    this.nextAt = now + GAP_MS
    if (this.onStart) this.onStart(ch)
    return ch
  }

  init() {
    this.airT = 0
    this.zipRun = 0
    this.cpCount = 0
    this.roofSeen = new Set()
  }

  update(now, player, dt) {
    if (dt === undefined) dt = this._last === undefined ? 0 : now - this._last
    this._last = now
    const ch = this.active
    if (!ch || !player) return
    const id = ch.id
    if (id === 'air') {
      if (player.grounded) this.airT = 0
      else {
        this.airT += dt
        if (this.airT >= ch.sec) this._win(now)
      }
    } else if (id === 'height') {
      if (player.pos.y >= 40) this._win(now)
    } else if (id === 'tall') {
      const t = this._tallest()
      if (t && player.pos.y >= t.top - 1.5) this._win(now)
    } else if (id === 'zips') {
      if (player.grounded && this.zipRun > 0) this.zipRun = 0
      if (this.zipRun >= 3) this._win(now)
    } else if (id === 'roofs') {
      if (this.roofSeen.size >= 5) this._win(now)
    } else if (id === 'cps') {
      if (this.cpCount >= 2) this._win(now)
    }
  }

  noteEscape(player, now) {
    const ch = this.active
    if (!ch || ch.id !== 'escapes' || !player) return false
    if (player.pos.y >= ESCAPE_PLAT_Y && this._onEsc(player)) this._win(now)
  }

  noteSlide(speed, onSlide, now) {
    const ch = this.active
    if (!ch || ch.id !== 'slide') return
    if (onSlide && speed >= 18 && this._onSlide(player)) this._win(now)
  }

  progressText(player) {
    const ch = this.active
    if (!ch) return ''
    if (ch.id === 'zips') return 'зипы ' + this.zipRun + '/3'
    if (ch.id === 'roofs') return 'крыши ' + this.roofSeen.size + '/5'
    if (ch.id === 'cps') return 'CP ' + this.cpCount + '/2'
    if (ch.id === 'air') return 'в воздухе ' + this.airT.toFixed(0) + ' с'
    if (ch.id === 'escapes') return 'y ' + Math.round(player ? player.pos.y : 0) + ' м'
    return ''
  }

  _check(now) {
    const ch = this.active
    if (!ch) return
    if (now >= ch.t0 + ch.sec * 1000 + 500) this._fail(now)
  }

  onZip() { this.zipRun += 1 }

  _onEsc(player) {
    const cs = this.world ?.colliders || []
    for (const c of cs) {
      if (!c.esc && !c.slide) continue
      const x = player.pos.x, z = player.pos.z
      if (x >= c.minX - 1 && x <= c.maxX + 1 &&
          z >= c.minZ - 1 && z <= c.maxZ + 1 &&
          player.pos.y >= c.bottom - 1 && player.pos.y <= c.top + 1) return true
    }
    return false
  }

  _onSlide(player) {
    if (!player || !player.sliding) return false
    return this._onEsc(player)
  }
  onCp() { this.cpCount += 1 }
  onRoof(x, z) { this.roofSeen.add(Math.round(x) + '/' + Math.round(z)) }

  _win(now) {
    if (!this.active) return
    const ch = this.active
    this.active = null
    this.streak += 1
    this.saveStreak()
    this.nextAt = now + GAP_MS
    if (this.onWin) this.onWin(ch, this.streak)
  }

  _fail(now) {
    if (!this.active) return
    const ch = this.active
    this.active  = null
    this.streak  = 0
    this.saveStreak()
    this.nextAt  = now + GAP_MS
    if (this.onFail) this.onFail(ch)
  }

  _tallest() {
    const bs = this.world?._tallBuildings || []
    let mx = null
    for (const b  of bs) if (!mx  || b.top > mx.top) mx = b
    return mx
  }
}
