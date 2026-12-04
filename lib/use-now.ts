'use client'

import { useEffect, useState } from 'react'

/**
 * Current time, resolved after mount to avoid a hydration mismatch and refreshed
 * hourly so time-based groupings (like "New Listing") update on their own.
 */
export function useNow(refreshMs = 60 * 60 * 1000): number | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const updateNow = () => setNow(Date.now())
    updateNow()
    const interval = window.setInterval(updateNow, refreshMs)
    return () => window.clearInterval(interval)
  }, [refreshMs])
  return now
}