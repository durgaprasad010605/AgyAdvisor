import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../services/api'

type Notification = { key: string; title: string; route: string; read: boolean }

export function PlanningNotifications() {
  const [items, setItems] = useState<Notification[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let open = true
    const load = async () => {
      try {
        const values = await api<Notification[]>('/workspace/notifications')
        if (open) { setItems(values); setError('') }
      } catch(e) { if (open) setError(errorMessage(e)) }
    }
    void load()
    const timer = window.setInterval(load, 30000)
    return () => { open = false; window.clearInterval(timer) }
  }, [])
  async function read(key: string) {
    try {
      await api('/workspace/notifications/' + encodeURIComponent(key) + '/read', 'POST')
      setItems(values => values.map(item => item.key === key ? {...item, read:true} : item))
    } catch(e) { setError(errorMessage(e)) }
  }
  const unread = items.filter(item => !item.read).length
  if (!items.length && !error) return null
  return <details className="panel panel-body planning-assistant">
    <summary>Planning updates{unread > 0 && ' · ' + unread + ' unread'}</summary>
    {error && <p role="alert">{error}</p>}
    <ul className="linked-list">{items.map(item => <li key={item.key}>
      <Link to={item.route}>{item.title}</Link>
      {!item.read && <button className="btn secondary" onClick={() => void read(item.key)}>Mark as read</button>}
    </li>)}</ul>
  </details>
}

