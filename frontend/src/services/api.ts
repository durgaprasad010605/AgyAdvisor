export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Record<string, string> = {}) {
    super(message)
  }
}

function fallbackMessage(status: number) {
  switch (status) {
    case 400: return 'Check the values you entered and try again.'
    case 401: return 'Sign in to continue.'
    case 403: return 'Request verification failed. Refresh the page and try again.'
    case 404:
    case 502:
    case 503:
    case 504: return 'The AgyAdvisor API is unavailable. Check that the backend is running and try again.'
    case 409: return 'This information is already in use or has changed. Check your details and try again.'
    case 429: return 'Too many attempts. Wait and try again.'
    default: return 'AgyAdvisor encountered an unexpected error. Try again.'
  }
}

async function request<T>(path: string, options: RequestInit = {}) {
  let response: Response
  try {
    response = await fetch('/api' + path, { credentials: 'same-origin', cache: 'no-store', ...options })
  } catch {
    throw new ApiError(0, 'Could not connect to AgyAdvisor. Check your connection and try again.')
  }
  if (!response.ok) {
    if (response.status === 401 && (path === '/auth/me' || !path.startsWith('/auth/'))) {
      window.dispatchEvent(new Event('agyadvisor:session-expired'))
    }
    const error = await response.json().catch(() => null)
    const status = response.status === 500 && !error ? 502 : response.status
    const message = typeof error?.message === 'string' && error.message.trim()
      ? error.message
      : fallbackMessage(status)
    throw new ApiError(response.status, message, error?.fields ?? {})
  }
  if (response.status === 204) return undefined as T
  try {
    return await response.json() as T
  } catch {
    throw new ApiError(response.status, 'The AgyAdvisor API returned an invalid response. Check the backend and proxy configuration.')
  }
}

let csrfRequest: Promise<{ token: string }> | undefined
export async function api<T>(path: string, method = 'GET', body?: unknown) {
  if (method === 'GET') return request<T>(path)
  csrfRequest ??= request<{ token: string }>('/auth/csrf').finally(() => { csrfRequest = undefined })
  const { token } = await csrfRequest
  return request<T>(path, { method, headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token }, body: JSON.stringify(body) })
}

export function errorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.'
  const errors = Object.values(error.fields)
  return errors.length ? errors.join('. ') : error.message
}
