export const FPS = 30
export const MIN = 6
export type Ratio = '16:9' | '9:16' | '1:1'
export interface Media {
  id: string
  name: string
  frames: number
  width: number
  height: number
  audio: boolean
  tiles: number
  scenes: number
  sample: boolean
}
export interface Clip {
  id: string
  media: string
  start: number
  end: number
  crop_x?: number
  crop_y?: number
  query: string
  score: number | null
  warning: 'weak' | 'reuse' | 'short' | 'review' | null
}
export interface Edit {
  name: string
  script: string
  seconds: number
  ratio: Ratio
  music: number
  original: number
  clips: Clip[]
}
export interface Project {
  id: string
  demo: boolean
  revision: number
  doc: Edit
  media: Media[]
}
export interface Summary { id: string; demo: boolean; name: string; count: number }
export interface Plan {
  excluded: string[]
  idea: string
  seconds: number
  shots: Array<{ clip: Clip; caption: string }>
}
export interface Job {
  id: string
  title: string
  kind: 'import' | 'export' | 'director'
  stage: string
  progress: number
  status: 'queued' | 'running' | 'failed' | 'done' | 'cancelled'
  result: { plan?: Plan; media?: Media; duplicate?: boolean; url?: string; size?: number } | null
}
export type Notice = (message: string, error?: boolean) => void

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export const api = async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
  const raw = body instanceof File
  const content = raw ? body : JSON.stringify(body)
  let res: Response
  try {
    res = await fetch('/api/' + path, {
      method, keepalive: method === 'PUT' && typeof content === 'string' && new Blob([content]).size < 65536,
      headers: { 'X-Frameweave': '1', 'Content-Type': raw ? 'application/octet-stream' : 'application/json' },
      body: content,
    })
  } catch {
    throw new Error('无法连接剪辑主机，请检查帧序和网络连接。')
  }
  if (!res.ok) {
    const failure = await res.json().catch(() => ({}))
    throw new ApiError(failure.error || '处理失败，请检查剪辑主机。', res.status)
  }
  return res.json()
}
export function message(err: unknown) {
  return err instanceof Error ? err.message : '操作未完成，请重试。'
}
export const source = (pid: string, mid: string) => '/api/projects/' + pid + '/media/' + mid
export const duration = (c: Clip) => c.end - c.start
export const length = (clips: Clip[]) => clips.reduce((sum, c) => sum + duration(c), 0)
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
export const pad = (n: number) => String(n).padStart(2, '0')
// Random UUID requires HTTPS. getRandomValues is also available on a LAN address.
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
  byte.toString(16).padStart(2, '0')).join('')
export const warn = { weak: '匹配较弱', reuse: '重复片段', short: '原镜头较短', review: '画面存疑' }
export function time(frames: number, decimals = 0) {
  const s = Math.floor(frames / FPS)
  return pad(Math.floor(s / 60)) + ':' + pad(s % 60) +
    (decimals ? '.' + String(Math.floor(frames % FPS / FPS * 10 ** decimals)).padStart(decimals, '0') : '')
}
export function seconds(frames: number) {
  return (frames / FPS).toFixed(frames % FPS ? 1 : 0) + ' 秒'
}
export const bytes = (n: number) => (n / 1024 ** 2).toFixed(1) + ' MB'

export function locate(clips: Clip[], frame: number) {
  let start = 0
  for (const [index, clip] of clips.entries()) {
    if (frame < start + duration(clip) || index === clips.length - 1) {
      return { index, start, clip }
    }
    start += duration(clip)
  }
  return { index: -1, start: 0, clip: undefined }
}

export function linesOf(text: string) {
  return text.split(/\r?\n/).map(s => s.trim().replace(/^(?:\d{1,2}[、.．)）]\s*|[-•]\s+)/, '')).filter(Boolean)
}

export function move<T>(list: T[], from: number, to: number) {
  const next = list.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

export function findShots(pid: string, queries: string[], frames: number, excluded: string[] = []) {
  return api<{ clips: Clip[]; alternatives: Clip[][] }>('projects/' + pid + '/match', 'POST',
    { queries, frames, excluded })
}

export function fileName(name: string) {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

export function exportList(doc: Edit, media: Media[]) {
  let cursor = 0
  const shots = doc.clips.map((c, index) => {
    const source = media.find(m => m.id === c.media)!
    const start = cursor
    cursor += duration(c)
    return { shot: index + 1, query: c.query, source: source.name, in: c.start,
      out: c.end, cropX: c.crop_x ?? 50, cropY: c.crop_y ?? 50, timelineIn: start, timelineOut: cursor, cosine: c.score, warning: c.warning }
  })
  const blob = new Blob([JSON.stringify({ title: doc.name, fps: FPS, endExclusive: true, ratio: doc.ratio, shots }, null, 2)],
    { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = fileName(doc.name) + '-镜头清单.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
