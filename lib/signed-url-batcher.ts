import type { ImageVariant } from '@/lib/property-images'

type Pending = {
  path: string
  variant: ImageVariant
  resolve: (url: string) => void
  reject: (error: Error) => void
}

const MAX_BATCH_ITEMS = 40
// Long enough to collect every image that mounts in the same render (main
// photo, neighbor preloads, a thumbnail group), short enough to be invisible.
const FLUSH_DELAY_MS = 8

const queues = new Map<string, Pending[]>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()

async function sendBatch(propertyId: string, batch: Pending[]) {
  try {
    const res = await fetch('/api/property-images/signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        propertyId,
        items: batch.map(({ path, variant }) => ({ path, variant })),
      }),
    })
    if (!res.ok) throw new Error(`Signed URL batch failed: ${res.status}`)
    const data = (await res.json()) as { urls?: Record<string, string | null> }
    for (const item of batch) {
      const url = data.urls?.[`${item.variant}:${item.path}`]
      if (url) item.resolve(url)
      else item.reject(new Error('Signed URL missing from response'))
    }
  } catch (error) {
    const err = error instanceof Error ? error : new Error('Signed URL batch failed')
    for (const item of batch) item.reject(err)
  }
}

function flush(propertyId: string) {
  timers.delete(propertyId)
  const queue = queues.get(propertyId) ?? []
  queues.delete(propertyId)
  for (let i = 0; i < queue.length; i += MAX_BATCH_ITEMS) {
    void sendBatch(propertyId, queue.slice(i, i + MAX_BATCH_ITEMS))
  }
}

/** Resolves a signed URL, coalescing concurrent requests for a property into one POST. */
export function requestSignedUrl(
  propertyId: string,
  path: string,
  variant: ImageVariant,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const queue = queues.get(propertyId) ?? []
    queue.push({ path, variant, resolve, reject })
    queues.set(propertyId, queue)
    if (queue.length >= MAX_BATCH_ITEMS) {
      clearTimeout(timers.get(propertyId))
      flush(propertyId)
    } else if (!timers.has(propertyId)) {
      timers.set(
        propertyId,
        setTimeout(() => flush(propertyId), FLUSH_DELAY_MS),
      )
    }
  })
}