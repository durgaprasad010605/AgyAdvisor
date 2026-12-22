import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { CareerEditor } from './Sections'

vi.mock('../../hooks/useWorkspace', () => ({ useWorkspace: () => ({}) }))

function renderCareer(stack: string) {
  return renderToStaticMarkup(<CareerEditor initial={{
    primary: 'Web Development', interests: ['Web Development', 'Software Development'],
    role: 'Java Full Stack Developer | ' + stack,
  }} />)
}

it('restores a Java web stack without requiring a second interest selection', () => {
  const html = renderCareer('React, MySQL, Spring Boot')
  expect(html).toContain('Java and Spring Boot are included')
  expect(html).toContain('<strong>Web Development</strong>')
  expect(html).not.toContain('Main interest')
  expect(html.match(/aria-pressed="true"[^>]*><span[^>]*>.*?<\/span>(React|MySQL)/g)).toHaveLength(2)
  expect(html).not.toContain('Choose only one')
})

it('explains a conflicting custom frontend selection before saving', () => {
  const html = renderCareer('React, Angular, MySQL')
  expect(html).toContain('Choose only one of these tools: React, Angular, Vue')
  expect(html).toContain('class="btn primary" disabled')
})
