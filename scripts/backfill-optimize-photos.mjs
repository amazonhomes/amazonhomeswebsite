import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'

// Generates the stored 320px/1280px WebP copies for every existing property
// photo locally with sharp, so browsing never uses Supabase Image Transformations.
// Idempotent: photos whose copies already exist are skipped. Pass --force to rebuild.
// Progress is printed per photo and mirrored to PROGRESS_FILE so a background
// run can be monitored; LOCK_FILE prevents two runs from overlapping.

const url = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const LOCK_FILE = '/tmp/backfill-optimized-photos.lock'
const PROGRESS_FILE = '/tmp/backfill-optimized-photos.progress.json'

function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

if (existsSync(LOCK_FILE)) {
  const pid = Number(readFileSync(LOCK_FILE, 'utf8'))
  if (pid && isRunning(pid)) {
    console.error(`Another backfill is already running (pid ${pid}). Exiting.`)
    process.exit(2)
  }
}
writeFileSync(LOCK_FILE, String(process.pid))
const releaseLock = () => {
  try {
    if (readFileSync(LOCK_FILE, 'utf8') === String(process.pid)) unlinkSync(LOCK_FILE)
  } catch {}
}
process.on('exit', releaseLock)
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))

const supabase = createClient(url, serviceKey, { auth: { persistSession: false } })
const force = process.argv.includes('--force')

const BUCKETS = ['property-images-private', 'property-previews']
// Must match OPTIMIZED_WIDTHS / optimizedPath in lib/property-images.ts.
const VARIANTS = [
  { width: 320, quality: 70 },
  { width: 1280, quality: 80 },
]
const ORIGINAL_RE = /^(properties\/[^/]+)\/([^/]+)\.[a-z0-9]+$/i
const CONCURRENCY = 3

async function listAll(bucket, prefix) {
  const items = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000, offset })
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`)
    items.push(...data)
    if (data.length < 1000) return items
  }
}

async function collectPhotos() {
  const photos = []
  for (const bucket of BUCKETS) {
    const folders = (await listAll(bucket, 'properties')).filter((item) => !item.id)
    for (const folder of folders) {
      const prefix = `properties/${folder.name}`
      const entries = await listAll(bucket, prefix)
      const existing = new Set(
        (await listAll(bucket, `${prefix}/optimized`)).map((item) => `${prefix}/optimized/${item.name}`),
      )
      for (const entry of entries) {
        if (!entry.id) continue
        const path = `${prefix}/${entry.name}`
        const match = ORIGINAL_RE.exec(path)
        if (!match || match[2].endsWith('-preview')) continue
        const targets = VARIANTS.map((v) => ({ ...v, path: `${match[1]}/optimized/${match[2]}-${v.width}.webp` }))
        const pending = force ? targets : targets.filter((t) => !existing.has(t.path))
        photos.push({ bucket, path, pending })
      }
    }
  }
  return photos
}

async function optimize({ bucket, path, pending }) {
  const storage = supabase.storage.from(bucket)
  const dl = await storage.download(path)
  if (dl.error) throw new Error(dl.error.message)
  const source = sharp(Buffer.from(await dl.data.arrayBuffer()), { failOn: 'none' }).rotate()
  for (const target of pending) {
    const bytes = await source
      .clone()
      .resize({ width: target.width, withoutEnlargement: true })
      .webp({ quality: target.quality })
      .toBuffer()
    const up = await storage.upload(target.path, bytes, {
      contentType: 'image/webp',
      cacheControl: '31536000',
      upsert: true,
    })
    if (up.error) throw new Error(up.error.message)
  }
}

async function main() {
  const startedAt = Date.now()
  console.log('Scanning buckets...')
  const photos = await collectPhotos()
  const stats = { total: photos.length, processed: 0, skipped: 0, succeeded: 0, failed: 0, failures: [] }

  const report = (line) => {
    const percent = stats.total ? ((stats.processed / stats.total) * 100).toFixed(1) : '100.0'
    const summary = `[${stats.processed}/${stats.total} ${percent}%] ok=${stats.succeeded} skipped=${stats.skipped} failed=${stats.failed}`
    console.log(line ? `${summary} ${line}` : summary)
    writeFileSync(
      PROGRESS_FILE,
      JSON.stringify({ ...stats, percent: Number(percent), pid: process.pid, startedAt, updatedAt: Date.now(), done: false }),
    )
  }

  const queue = []
  for (const photo of photos) {
    if (photo.pending.length === 0) stats.skipped++, stats.processed++
    else queue.push(photo)
  }
  report(`total=${stats.total} to-optimize=${queue.length}`)

  let next = 0
  async function worker() {
    while (next < queue.length) {
      const photo = queue[next++]
      try {
        await optimize(photo)
        stats.succeeded++
        stats.processed++
        report(`ok   ${photo.bucket}/${photo.path}`)
      } catch (error) {
        stats.failed++
        stats.processed++
        stats.failures.push({ path: `${photo.bucket}/${photo.path}`, error: error.message })
        report(`fail ${photo.bucket}/${photo.path}: ${error.message}`)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  writeFileSync(PROGRESS_FILE, JSON.stringify({ ...stats, percent: 100, pid: process.pid, startedAt, updatedAt: Date.now(), done: true }))
  console.log(
    `DONE total=${stats.total} processed=${stats.processed} skipped=${stats.skipped} succeeded=${stats.succeeded} failed=${stats.failed} seconds=${Math.round((Date.now() - startedAt) / 1000)}`,
  )
  if (stats.failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
