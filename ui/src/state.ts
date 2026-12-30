import { useEffect, useRef, useState } from 'react'
import { api, ApiError, clamp, Edit, FPS, Job, message, Notice, Project } from './core'

export function useEditing(project: Project, notify: Notice) {
  const [doc, setDoc] = useState(project.doc)
  const [status, setStatus] = useState<'saved' | 'saving' | 'failed' | 'conflict'>('saved')
  const undo = useRef<Edit[]>([])
  const redo = useRef<Edit[]>([])
  const revision = useRef(project.revision)
  const queue = useRef<Promise<void> | null>(null)
  const pending = useRef<Edit | null>(null)
  const current = useRef(doc)

  function flush(): Promise<void> {
    if (queue.current) return queue.current
    if (!pending.current) return Promise.resolve()
    setStatus('saving')
    queue.current = (async () => {
      while (pending.current) {
        const next = pending.current
        const saved = await api<{ revision: number }>('projects/' + project.id, 'PUT',
          { doc: next, revision: revision.current })
        revision.current = saved.revision
        if (pending.current === next) pending.current = null
      }
      setStatus('saved')
    })().catch(e => {
      setStatus(e instanceof ApiError && e.status === 409 ? 'conflict' : 'failed')
      throw e
    }).finally(() => { queue.current = null })
    return queue.current
  }
  function apply(next: Edit) {
    current.current = next
    setDoc(next)
    pending.current = next
    void flush().catch(e => notify(message(e), true))
  }
  function edit(patch: Partial<Edit>) {
    const next = { ...current.current, ...patch }
    if (next.clips.length > 100 || next.clips.reduce((n, c) => n + c.end - c.start, 0) > 3600 * FPS) {
      notify('时间线最多支持 100 个镜头、60 分钟。', true)
      return
    }
    undo.current.push(current.current)
    if (undo.current.length > 80) undo.current.shift()
    redo.current = []
    apply(next)
  }
  function travel(back: boolean) {
    const previous = (back ? undo : redo).current.pop()
    if (previous) {
      ;(back ? redo : undo).current.push(current.current)
      apply(previous)
    }
  }
  function receive(next: Project) {
    if (pending.current || next.revision < revision.current) return false
    if (next.revision > revision.current) {
      revision.current = next.revision
      undo.current = []
      redo.current = []
      current.current = next.doc
      setDoc(next.doc)
      notify('已同步另一台设备的修改')
    }
    return true
  }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  return { doc, edit, travel, status, flush, revision, receive, canUndo: undo.current.length > 0, canRedo: redo.current.length > 0 }
}

interface SyncResult { sharing: boolean; project: Project | null }

export function useProjectSync(pid: string, active: boolean, revision: number, count: number,
  receive: (update: SyncResult) => void) {
  const [offline, setOffline] = useState(false)
  const latest = useRef(receive)
  latest.current = receive
  useEffect(() => {
    if (!active) return
    let cancelled = false
    let inFlight = false
    async function sync() {
      if (document.hidden || inFlight) return
      inFlight = true
      try {
        const next = await api<SyncResult>('projects/' + pid + '/sync?revision=' + revision + '&media_count=' + count)
        if (cancelled) return
        setOffline(false)
        latest.current(next)
      } catch {
        if (!cancelled) setOffline(true)
      } finally { inFlight = false }
    }
    const timer = setInterval(sync, 3500)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      cancelled = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
    }
  }, [pid, active, revision, count])
  return offline
}

export function usePlayer(total: number) {
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const head = useRef(0)
  const seek = (pos: number) => {
    setPlaying(false)
    head.current = Math.max(0, Math.round(pos))
    setFrame(head.current)
  }
  const toggle = () => {
    if (total <= 0) return
    if (!playing && head.current >= total) seek(0)
    setPlaying(!playing)
  }
  useEffect(() => {
    if (!playing) return
    const base = performance.now() - head.current / FPS * 1000
    let request: number
    const step = (now: number) => {
      const pos = clamp(Math.floor((now - base) / 1000 * FPS), 0, total)
      if (pos !== head.current) {
        head.current = pos
        setFrame(pos)
      }
      if (pos >= total) setPlaying(false)
      else request = requestAnimationFrame(step)
    }
    request = requestAnimationFrame(step)
    return () => cancelAnimationFrame(request)
  }, [playing, total])
  return { frame: Math.min(frame, total), playing, seek, toggle, pause: () => setPlaying(false) }
}
export type Player = ReturnType<typeof usePlayer>

export function useJobs(pid: string, complete: (job: Job) => void, notify: Notice) {
  const [jobs, setJobs] = useState<Job[]>([])
  const active = useRef(new Set<string>())
  const mounted = useRef(true)
  const onComplete = useRef(complete)
  const onNotice = useRef(notify)
  onComplete.current = complete
  onNotice.current = notify

  async function watch(job: Job) {
    if (active.current.has(job.id)) return
    active.current.add(job.id)
    try {
      while (mounted.current) {
        setJobs(list => [...list.filter(j => j.id !== job.id), job])
        if (job.status === 'done') {
          onComplete.current(job)
          break
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          onNotice.current(job.title + ' · ' + job.stage, job.status === 'failed')
          break
        }
        await new Promise(resolve => setTimeout(resolve, 450))
        if (mounted.current) job = await api<Job>('jobs/' + job.id)
      }
    } catch (e) {
      onNotice.current(message(e), true)
    } finally {
      active.current.delete(job.id)
      if (mounted.current) setJobs(list => list.filter(j => j.id !== job.id))
    }
  }
  useEffect(() => {
    mounted.current = true
    api<Job[]>('projects/' + pid + '/jobs').then(list => list.forEach(watch)).catch(e => notify(message(e), true))
    return () => { mounted.current = false }
  }, [pid])
  function cancel(id: string) {
    void api('jobs/' + id, 'DELETE').catch(e => notify(message(e), true))
  }
  return { jobs, watch, cancel }
}
