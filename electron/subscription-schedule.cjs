'use strict'
const HOUR = 3600000
const validHours = n => Number.isInteger(n) && n >= 0 && n <= 87600

function schedule(hours, now = Date.now(), failures = 0) {
  const autoUpdateHours = validHours(hours) ? hours : 6
  const retry = Math.min(autoUpdateHours * HOUR, 300000 * 2 ** Math.min(10, failures - 1))
  const delay = failures ? retry : autoUpdateHours * HOUR
  return { autoUpdateHours, nextUpdateAt: autoUpdateHours ? new Date(now + delay).toISOString() : null, updateFailures: failures }
}

function restoreSchedule(s, now = Date.now()) {
  // Existing subscriptions get a full initial interval even when last fetched months ago.
  if (!validHours(s.autoUpdateHours)) return schedule(6, now)
  const failures = Number.isInteger(s.updateFailures) && s.updateFailures > 0 ? Math.min(11, s.updateFailures) : 0
  const restored = schedule(s.autoUpdateHours, now, failures)
  const due = Date.parse(s.nextUpdateAt)
  if (s.autoUpdateHours && Number.isFinite(due)) restored.nextUpdateAt = new Date(Math.min(due, Date.parse(restored.nextUpdateAt))).toISOString()
  return restored
}

class SubscriptionScheduler {
  constructor(engine) {
    this.engine = engine
    this.jobs = new Map()
    this.tail = Promise.resolve()
  }

  enqueue(id, run) {
    if (this.jobs.has(id)) return this.jobs.get(id)
    const job = this.tail.then(run).finally(() => this.jobs.delete(id))
    this.jobs.set(id, job)
    this.tail = job.catch(() => {})
    return job
  }

  async check(now = Date.now()) {
    if (this.jobs.size || this.engine._shuttingDown) return
    const s = this.engine.state.subscriptions
      .filter(x => x.enabled !== false && x.autoUpdateHours && Date.parse(x.nextUpdateAt) <= now)
      .sort((a,b) => Date.parse(a.nextUpdateAt) - Date.parse(b.nextUpdateAt))[0]
    if (!s) return
    const due = s.nextUpdateAt
    const valid = () => !this.engine._shuttingDown && this.engine.state.subscriptions.some(x =>
      x.id === s.id && x.enabled !== false && x.autoUpdateHours && x.nextUpdateAt === due)
    await this.engine.refreshSubscription(s.id, valid)
  }

  start() {
    // Check wall time on every tick, including the first tick after waking.
    // Catch up at most one subscription per tick, never replay missed cycles.
    this.stop()
    this.timer = setInterval(() => this.check().catch(() => {}), 15000)
    this.timer.unref?.()
  }

  stop() { clearInterval(this.timer) }
}

module.exports = { validHours, schedule, restoreSchedule, SubscriptionScheduler }
