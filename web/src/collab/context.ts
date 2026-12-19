import { createContext, useContext } from 'react'

import type { GuestCollabActions, GuestCollabState } from './useGuestCollab'
import type { HostCollabActions, HostCollabState } from './useHostCollab'

export interface CollabContextValue {
  host: { state: HostCollabState; actions: HostCollabActions }
  guest: { state: GuestCollabState; actions: GuestCollabActions }
}

export const CollabContext = createContext<CollabContextValue | null>(null)

export function useCollab(): CollabContextValue {
  const value = useContext(CollabContext)
  if (!value) throw new Error('useCollab 必须在 CollabProvider 里用')
  return value
}
