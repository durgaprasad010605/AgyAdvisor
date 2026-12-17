import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { initialPlanning } from '../context/planning'
import { ConstraintForm } from './ConstraintForm'

vi.mock('../hooks/useWorkspace', () => ({
  useWorkspace: () => ({ planning: initialPlanning }),
}))

describe('advisor draft confirmation', () => {
  it('shows the clarification without a save form for a negated change', () => {
    const markup = renderToStaticMarkup(<ConstraintForm draft={{
      actionable: false, clarification: 'Confirm a single change in the planning form.',
    }} />)
    expect(markup).toContain('Confirm a single change in the planning form.')
    expect(markup).not.toContain('<form')
  })

  it('preselects the interpreted assignment priority and requires confirmation', () => {
    const markup = renderToStaticMarkup(<ConstraintForm draft={{
      kind: 'assignment', title: 'Network worksheet', duration: 45, priority: 'High',
    }} />)
    expect(markup).toContain('<option value="High" selected="">High</option>')
    expect(markup).toContain('Confirm change')
  })
})
