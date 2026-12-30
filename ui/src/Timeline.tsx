import { CSSProperties, memo, PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight, BetweenHorizontalStart, Copy, Film, Maximize2, Minus, Music2,
  Plus, Redo2, Scissors, SlidersHorizontal, StepBack, StepForward, Trash2, Undo2, Volume2, VolumeX,
} from 'lucide-react'
import { api, clamp, Clip, duration, Edit, FPS, length, locate, Media, MIN, pad, time } from './core'
import { IconButton, Thumb } from './shared'
import { Player } from './state'

interface Props {
  pid: string; doc: Edit; media: Map<string, Media>; player: Player
  edit: (patch: Partial<Edit>) => void
  jump: (index: number) => void; moveShot: (from: number, to: number) => void
  canUndo: boolean; canRedo: boolean; history: (back: boolean) => void
  cut: () => void; remove: () => void; duplicate: () => void; music: () => void
  inspect: (index: number, replace: boolean) => void
}

const Frames = memo(function Frames({ pid, clip, media, width }: {
  pid: string; clip: Clip; media: Media; width: number
}) {
  const count = clamp(Math.round(width / 79), 1, 120)
  return <span className="strip">{Array.from({ length: count }, (_, i) =>
    <Thumb key={i} pid={pid} media={media} frame={clip.start + (i + 0.5) / count * duration(clip)} />)}</span>
})

const Wave = memo(function Wave({ width, total }: { width: number; total: number }) {
  const [peaks, setPeaks] = useState<number[]>([])
  useEffect(() => { api<number[]>('peaks').then(setPeaks).catch(() => {}) }, [])
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!peaks.length || !total) return
    const el = canvas.current!
    const count = Math.max(Math.floor(width / 3), 1)
    el.width = Math.min(count * 6, 16000)
    el.height = 88
    const ctx = el.getContext('2d')!
    const unit = el.width / count
    const span = total / FPS * 40 / count
    ctx.fillStyle = '#63cfb1'
    for (let i = 0; i < count; i++) {
      const start = Math.floor(i * span)
      const end = Math.max(start + 1, Math.floor((i + 1) * span))
      let sum = 0
      for (let j = start; j < end; j++) sum += peaks[j % peaks.length]
      const height = Math.max(3, (sum / (end - start)) * 0.79)
      ctx.fillRect(i * unit, (88 - height) / 2, unit * 0.61, height)
    }
  }, [peaks, total, width])
  return <canvas aria-hidden="true" ref={canvas} />
})

const Ruler = memo(function Ruler({ width, total }: { width: number; total: number }) {
  const secondWidth = width * FPS / Math.max(1, total)
  const steps = [0.1, 0.2, 0.5, 1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 300, 600]
  const step = steps.find(n => n * secondWidth >= 72) ?? 600
  const count = Math.ceil(total / FPS / step)
  return <>{Array.from({ length: count }, (_, i) => {
    const t = i * step
    const pos = t * secondWidth
    return <span className="tick" key={i} style={{ left: pos, width: step * secondWidth }}>
      {(pos < width - 35 || i === 0) && <span className="mono">{time(Math.round(t * FPS), step < 1 ? 1 : 0)}</span>}
      {[1, 2, 3, 4].map(k => <i key={k} style={{ left: 20 * k + '%' }} />)}
    </span>
  })}</>
})

export function Timeline({ pid, doc, media, player, edit, jump, moveShot, canUndo, canRedo, history,
  cut, remove, duplicate, music, inspect }: Props) {
  const { clips } = doc
  const { frame, playing } = player
  const { index, start, clip } = locate(clips, frame)
  const splitReady = clip && frame - start >= MIN && duration(clip) - (frame - start) >= MIN
  const total = length(clips)
  const viewport = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const [screen, setScreen] = useState(1000)
  const [zoom, setZoom] = useState(1)
  const [dragTo, setDragTo] = useState(-1)
  const [trim, setTrim] = useState<{ id: string; start: number; end: number } | null>(null)
  const width = Math.round(screen * zoom)
  const unit = width / (total || 24 * FPS)
  const activeX = unit * frame

  useLayoutEffect(() => {
    const element = viewport.current!
    const observer = new ResizeObserver(() => setScreen(Math.max(200, element.clientWidth - 28)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = viewport.current!
    if (activeX < el.scrollLeft || activeX > el.scrollLeft + screen) {
      el.scrollLeft = Math.max(0, activeX - (playing ? screen * 0.18 : screen / 2))
    }
  }, [activeX, playing, screen])

  function position(x: number) {
    return clamp(Math.round((x - track.current!.getBoundingClientRect().left) / unit), 0, total)
  }

  function scrub(e: ReactPointerEvent<HTMLDivElement>) {
    if (!total || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    player.seek(position(e.clientX))
  }

  function resize(e: ReactPointerEvent, c: Clip, side: 'start' | 'end', i: number) {
    e.stopPropagation()
    e.preventDefault()
    const anchor = e.clientX
    const sourceLength = media.get(c.media)!.frames
    jump(i)
    let next = c
    function adjust(event: PointerEvent) {
      const delta = Math.round((event.clientX - anchor) / unit)
      const value = side === 'start' ? clamp(c.start + delta, 0, c.end - MIN)
        : clamp(c.end + delta, c.start + MIN, sourceLength)
      next = { ...c, [side]: value }
      setTrim(next)
    }
    function finish() {
      window.removeEventListener('pointermove', adjust)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      setTrim(null)
      if (next[side] !== c[side]) edit({ clips: clips.map(original => original === c ? next : original) })
    }
    window.addEventListener('pointermove', adjust)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  return <section className="timeline" aria-label="剪辑时间线">
    <div className="tools">
      <IconButton label="撤销" disabled={!canUndo} onClick={() => history(true)}><Undo2 /></IconButton>
      <IconButton label="重做" disabled={!canRedo} onClick={() => history(false)}><Redo2 /></IconButton>
      <i className="divider" />
      <IconButton label="分割镜头" disabled={!splitReady} onClick={cut}><Scissors /></IconButton>
      <IconButton label="复制镜头" disabled={!clip} onClick={duplicate}><Copy /></IconButton>
      <IconButton label="删除镜头" disabled={!clip} onClick={remove}><Trash2 /></IconButton>
      <i className="divider" />
      <button className="toolText" disabled={!clip} aria-label="精剪" onClick={() => inspect(index, false)}>
        <SlidersHorizontal />精剪
      </button>
      <button className="toolText" disabled={!clip} aria-label="替换镜头" onClick={() => inspect(index, true)}>
        <ArrowLeftRight />替换镜头
      </button>
      <div className="spacer" />
      <div className="zoom">
        <IconButton label="缩小时间线" disabled={zoom <= 0.6} onClick={() => setZoom(Math.max(0.6, zoom - 0.25))}><Minus /></IconButton>
        <input aria-label="时间线缩放" type="range" min={0.6} max={5} step={0.05} value={zoom}
          onChange={e => setZoom(Number(e.target.value))} />
        <IconButton label="放大时间线" disabled={zoom >= 5} onClick={() => setZoom(Math.min(5, zoom + 0.25))}><Plus /></IconButton>
        <i className="divider" />
        <IconButton label="适应时间线宽度" onClick={() => setZoom(1)}><Maximize2 /></IconButton>
      </div>
    </div>
    <div className="tracks">
      <div className="gutter">
        <div className="trackLabel"><Film /><IconButton label={doc.original ? '关闭原声' : '开启原声'}
          onClick={() => edit({ original: doc.original ? 0 : 100 })}>{doc.original ? <Volume2 /> : <VolumeX />}</IconButton></div>
        <div className="trackLabel audioLabel"><Music2 /><IconButton label={doc.music ? '关闭配乐' : '开启配乐'}
          onClick={() => edit({ music: doc.music ? 0 : 80 })}>{doc.music ? <Volume2 /> : <VolumeX />}</IconButton></div>
      </div>
      <div className="viewport" ref={viewport}>
        <div className="track" ref={track} style={{ width }} data-testid="track">
          <div className="ruler" data-testid="ruler" onPointerDown={scrub}
            onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) player.seek(position(e.clientX)) }}>
            <Ruler width={width} total={total || 24 * FPS} />
          </div>
          <div className="videoTrack">
            {clips.map((c, i) => {
              const item = media.get(c.media)!
              const pixels = duration(c) * unit
              const visible = trim?.id === c.id ? { ...c, ...trim } : c
              const sizing = { width: pixels, '--trimLeft': (visible.start - c.start) * unit + 'px',
                '--trimRight': (c.end - visible.end) * unit + 'px' } as CSSProperties
              return <div key={c.id} data-testid="timeline-clip" style={sizing}
                className={'timelineClip' + (index === i ? ' chosen' : '') + (i === dragTo ? ' drop' : '')}
                onDragOver={e => { e.preventDefault(); setDragTo(i) }} onDragEnd={() => setDragTo(-1)}
                onDrop={e => {
                  e.preventDefault()
                  setDragTo(-1)
                  const from = e.dataTransfer.getData('application/x-shot')
                  if (from) moveShot(Number(from), i)
                }}>
                <div className="segment">
                  <button className="segmentBody" draggable title={c.query + ' · 双击精剪'}
                    aria-label={'镜头 ' + (i + 1) + ' ' + c.query} onDragStart={e => {
                      player.pause()
                      e.dataTransfer.setData('application/x-shot', String(i))
                    }}
                    onClick={e => player.seek(e.detail ? clamp(position(e.clientX), length(clips.slice(0, i)),
                      length(clips.slice(0, i + 1)) - 1) : length(clips.slice(0, i)))}
                    onDoubleClick={() => inspect(i, false)}>
                    <Frames pid={pid} clip={visible} media={item} width={pixels} />
                    <span className="segmentName"><b className="mono">{pad(i + 1)}</b>
                      {pixels >= 90 && <span>{item.name.replace(/\.[^.]+$/, '')}</span>}
                    </span>
                  </button>
                  {index === i && ['start', 'end'].map(side =>
                    <span key={side} role="presentation" className={'handle ' + side} title="拖动裁切"
                      onPointerDown={e => resize(e, c, side as 'start' | 'end', i)} />)}
                  {trim?.id === c.id && <span className="trimTime">{((trim.end - trim.start) / FPS).toFixed(2)}s</span>}
                </div>
              </div>
            })}
            {!clips.length && <div className="emptyTrack"><BetweenHorizontalStart />生成初剪或从素材库添加镜头</div>}
          </div>
          <button className={'audioTrack' + (doc.music ? '' : ' muted')} onClick={music} aria-label="配乐和原声设置">
            {doc.music > 0 && total > 0 && <Wave width={width} total={total} />}
            <span><Music2 />{doc.music ? 'Coastline' : '添加配乐'}</span>
          </button>
          {!!total && <div className="playhead" style={{ transform: 'translateX(' + activeX + 'px)' }}
            onPointerDown={scrub} onPointerMove={e => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) player.seek(position(e.clientX))
            }}><i /></div>}
        </div>
      </div>
    </div>
    {clip && <div className="frameSteps">
      <IconButton label="前一帧" disabled={frame <= 0} onClick={() => player.seek(frame - 1)}><StepBack /></IconButton>
      <span className="mono">镜头 {pad(index + 1)} · {Math.min(frame - start + 1, duration(clip))} / {duration(clip)} 帧</span>
      <IconButton label="后一帧" disabled={frame >= total - 1} onClick={() => player.seek(frame + 1)}><StepForward /></IconButton>
    </div>}
  </section>
}
