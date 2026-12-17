const loopbackHosts = ['localhost', '127.0.0.1', '[::1]']
export const uiPreview = import.meta.env.DEV
  && import.meta.env.MODE === 'preview'
  && loopbackHosts.includes(window.location.hostname)
