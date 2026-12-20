import type { ReactNode } from 'react'

import { CollabContext } from './context'
import { useGuestCollab } from './useGuestCollab'
import { useHostCollab } from './useHostCollab'
import './collab.css'

/** 放在 SessionProvider 里面：主机同步/远端副本都依赖当前工程 Session。 */
export function CollabProvider({ children }: { children: ReactNode }) {
  const host = useHostCollab()
  const guest = useGuestCollab()
  return <CollabContext.Provider value={{ host, guest }}>{children}</CollabContext.Provider>
}
