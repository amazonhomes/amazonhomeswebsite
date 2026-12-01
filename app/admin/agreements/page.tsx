'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { AdminHeader, AdminMobileNav, AdminSidebar } from '@/components/admin/admin-nav'
import { AgreementsWorkspace } from '@/components/admin/agreements-workspace'
import { useStore } from '@/lib/store'

export default function AdminAgreementsPage() {
  const router = useRouter()
  const { ready, currentUser, logout } = useStore()

  useEffect(() => {
    if (ready && (!currentUser || currentUser.role !== 'admin')) router.replace('/login?redirect=/admin/agreements')
  }, [ready, currentUser, router])

  if (!ready || !currentUser || currentUser.role !== 'admin') {
    return <div className="flex min-h-dvh items-center justify-center bg-secondary"><p className="text-sm text-muted-foreground">Loading…</p></div>
  }

  return (
    <div className="flex min-h-dvh bg-secondary">
     // <AdminSidebar active="agreements" user={currentUser} onLogout={() => { logout(); router.push('/') }} />
      //<div className="flex min-w-0 flex-1 flex-col">
      //  <AdminHeader title="Agreements" />
       // <AdminMobileNav active="agreements" />
       // <main className="min-w-0 flex-1 px-4 py-6 sm:px-5 lg:px-6">
        //  <div className="w-full min-w-0"><AgreementsWorkspace /></div>
        //</main>
      </div>
    </div>
  )
}