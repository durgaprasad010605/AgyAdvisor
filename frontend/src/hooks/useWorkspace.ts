import { useContext } from 'react'
import { WorkspaceContext } from '../context/WorkspaceContext'

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext)
  if (!workspace) throw new Error('WorkspaceProvider is missing')
  return workspace
}
