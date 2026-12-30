import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight, Check, ChevronDown, CircleAlert, CornerDownLeft, Film, LoaderCircle,
  Pause, Play, ScanSearch, Scissors, Search, Sparkles, WandSparkles,
} from 'lucide-react'
import { clamp, Clip, duration, Edit, findShots, FPS, linesOf, Media, message, MIN, newId, seconds, source, time, warn } from './core'
import { Modal, Thumb } from './shared'

interface BaseProps {
  doc: Edit; pid: string; media: Media[]; close: () => void
}

export function defaultExcluded(media: Media[]) {
  return media.some(m => !m.sample) ? media.filter(m => m.sample).map(m => m.id) : []
}

export function ShotSettings({ media, excluded, setExcluded, size, setSize, busy }: {
  media: Media[]; excluded: string[]; setExcluded: (ids: string[]) => void
  size: number; setSize: (n: number) => void; busy: boolean
}) {
  const [show, setShow] = useState(false)
  return <>
    <div className="formRow">
      <button disabled={busy} className="plainSelect" aria-expanded={show} onClick={() => setShow(!show)}>
        <Film />使用 {media.length - excluded.length} 条素材<ChevronDown />
      </button>
      <label className="plainSelect">每镜 {size} 秒<ChevronDown />
        <select disabled={busy} aria-label="每镜时长" value={size} onChange={e => setSize(Number(e.target.value))}>
          {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1} 秒</option>)}
        </select>
      </label>
    </div>
    {show && <div className="selectMedia">
      <div><b>选择参与匹配的素材</b>
        <button disabled={busy} onClick={() => setExcluded(excluded.length ? [] : media.map(m => m.id))}>
          {excluded.length ? '全选' : '全不选'}
        </button></div>
      {media.map(m => <label key={m.id}>
        <input type="checkbox" disabled={busy} checked={!excluded.includes(m.id)} onChange={e =>
          setExcluded(e.target.checked ? excluded.filter(id => id !== m.id) : [...excluded, m.id])} />
        {m.name}<small>{m.sample && '示例 · '}{seconds(m.frames)}</small></label>)}
    </div>}
  </>
}

export function Composer({ doc, pid, media, close, apply }: BaseProps & { apply: (patch: Partial<Edit>) => void }) {
  const [script, setScript] = useState(doc.script || doc.clips.map(c => c.query).join('\n'))
  const [shotSeconds, setSeconds] = useState(doc.seconds)
  const [excluded, setExcluded] = useState(() => defaultExcluded(media))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const queries = linesOf(script)
  const count = media.length - excluded.length
  const invalid = queries.length > 32 || queries.some(q => q.length > 120)
  const gutter = useRef<HTMLDivElement>(null)
  async function generate() {
    if (busy || !queries.length || !count || invalid) return
    setBusy(true)
    setError('')
    try {
      const { clips } = await findShots(pid, queries, shotSeconds * FPS, excluded)
      apply({ clips, seconds: shotSeconds, script })
    } catch (e) { setError(message(e)); setBusy(false) }
  }
  return <Modal title="分镜脚本" icon={<Sparkles />} onClose={close} className="composer">
    <p className="hint">每行描述一个画面，AI 会从选中的素材里找出片段，按顺序剪在一起。</p>
    <div className="scriptBox">
      <div className="numbered">
        <div className="lineNums mono" aria-hidden="true" ref={gutter}>
          {script.split('\n').map((_, i) => <div key={i}>{i + 1}</div>)}
        </div>
        <textarea aria-label="分镜脚本" placeholder={'例如，远处的山和海岸线\n一辆车沿着海边公路行驶\n夕阳下的帆船'}
          wrap="off" autoFocus spellCheck={false} value={script} maxLength={4000}
          onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void generate() }}
          onScroll={e => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop }}
          onChange={e => setScript(e.target.value)} />
      </div>
      <div className="scriptSummary">
        <span className={invalid ? 'dangerText' : ''}>{queries.length} / 32 个镜头</span>
        <button onClick={() => setScript('')}>清空</button>
      </div>
    </div>
    <ShotSettings media={media} excluded={excluded} setExcluded={setExcluded}
      size={shotSeconds} setSize={setSeconds} busy={busy} />
    {(invalid || error || !count) && <p className="formError">
      {invalid ? '最多 32 个镜头，每行至多 120 字。' : (!count ? '请至少选择一条素材。' : error)}
    </p>}
    <div className="modalFoot">
      <span className="hint">预计 {queries.length * shotSeconds} 秒{doc.clips.length > 0 && ' · 将替换时间线，可撤销'}</span>
      <button className="primary" disabled={busy || invalid || !queries.length || !count} onClick={generate}>
        {busy ? <LoaderCircle className="spin" /> : <WandSparkles />}{busy ? '正在匹配' : '生成初剪'}<CornerDownLeft />
      </button>
    </div>
  </Modal>
}

export type CutTarget = { index: number; media?: Media; replace?: boolean; candidate?: Clip }

function asClip(m: Media, frames: number): Clip {
  return { id: newId(), media: m.id, start: 0, end: Math.min(frames, m.frames), score: null, warning: null, query: m.name.slice(0, 120) }
}

export function CutDialog({ doc, pid, media, close, target, apply, excluded = [] }: BaseProps & {
  target: CutTarget; apply: (clip: Clip) => void; excluded?: string[]
}) {
  const previous = doc.clips[target.index]
  const initial = target.candidate || previous || asClip(target.media || media[0], target.media?.frames || doc.seconds * FPS)
  const [clip, setClip] = useState(initial)
  const [query, setQuery] = useState(previous?.query || target.candidate?.query || '')
  const [results, setResults] = useState<Clip[]>([])
  const searchId = useRef(0)
  const [show, setShow] = useState(target.replace || (!previous && !target.media && !target.candidate))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(initial.start)
  const video = useRef<HTMLVideoElement>(null)
  const item = media.find(m => m.id === clip.media)!
  const end = clip.end
  const start = clip.start
  const heading = !previous ? '添加镜头' : (show ? '替换镜头' : '精剪镜头')
  const same = (a: Clip, b: Clip) => a.media === b.media && a.start === b.start && a.end === b.end
  const displayed = busy ? [] : results.length ? results :
    media.filter(m => !excluded.includes(m.id)).map(m => asClip(m, duration(initial)))

  function seek(frame: number) {
    const v = video.current!
    v.pause()
    setPos(frame)
    if (v.readyState) v.currentTime = frame / FPS
  }
  function choose(next: Clip) {
    setClip(next)
    seek(next.start)
  }
  async function search(selectFirst = false) {
    const request = ++searchId.current
    if (!query.trim()) { setResults([]); return }
    setError('')
    setBusy(true)
    try {
      const found = await findShots(pid, [query.trim()], duration(initial), excluded)
      if (request !== searchId.current) return
      setResults(found.alternatives[0])
      if (selectFirst) choose(found.alternatives[0][0])
    } catch (e) {
      if (request === searchId.current) setError(message(e))
    } finally {
      if (request === searchId.current) setBusy(false)
    }
  }
  useEffect(() => { if (show && query) void search() }, [])
  useEffect(() => {
    if (!playing) return
    const v = video.current!
    let raf: number
    const tick = () => {
      const at = Math.floor(v.currentTime * FPS)
      if (at >= end || v.ended) {
        v.pause()
        setPos(end - 1)
        v.currentTime = (end - 1) / FPS
        return
      }
      setPos(at)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, end])

  function toggle() {
    const v = video.current!
    if (!v.paused) { v.pause(); return }
    if (pos < start || pos >= end - 1) v.currentTime = start / FPS
    void v.play().catch(() => setError('暂时无法播放该片段。'))
  }
  function change(side: 'start' | 'end', frame: number) {
    const value = side === 'start' ? clamp(frame, 0, end - MIN) : clamp(frame, start + MIN, item.frames)
    setClip({ ...clip, [side]: value })
    seek(side === 'start' ? value : value - 1)
  }
  return <Modal title={heading} className={'cutDialog' + (show ? ' wide' : '')} onClose={close}
    icon={show ? <ArrowLeftRight /> : <Scissors />}>
    <div className="cutLayout">
      <div className="trimPane">
        <video ref={video} src={source(pid, item.id) + '/preview.mp4'} playsInline
          onLoadedMetadata={e => { e.currentTarget.currentTime = start / FPS }}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onClick={toggle} />
        <div className="trimTitle"><b title={item.name}>{item.name}</b><small>{item.width} × {item.height} · {seconds(item.frames)}</small></div>
        <div className="sourceSeek">
          <span style={{ left: 100 * start / item.frames + '%', width: 100 * (end - start) / item.frames + '%' }} />
          <input type="range" aria-label="原片进度" min={0} max={item.frames - 1} value={pos}
            onChange={e => seek(Number(e.target.value))} />
        </div>
        <div className="markControls">
          <button onClick={() => change('start', pos)}>设为入点</button>
          <button onClick={toggle} className="mono">{playing ? <Pause /> : <Play />}{time(pos, 2)}</button>
          <button onClick={() => change('end', pos + 1)}>设为出点</button>
        </div>
        <div className="rangeFields">
          <label>入点（秒）<TimeInput label="入点秒数" frame={start} set={v => change('start', v)} /></label>
          <span>—</span>
          <label>出点（秒）<TimeInput label="出点秒数" frame={end} set={v => change('end', v)} /></label>
          <label>选段时长<b className="mono">{(duration(clip) / FPS).toFixed(2)} s</b></label>
        </div>
        {clip.warning === 'weak' && <p className="weak"><CircleAlert />画面匹配较弱，请确认选段或换一种描述。</p>}
        {clip.warning === 'review' && <p className="weak"><CircleAlert />AI 在中间帧中未能确认描述，请播放核对。</p>}
      </div>
      {show && <div className="alternatives">
        <form className="searchBox" onSubmit={e => { e.preventDefault(); void search(true) }}>
          <ScanSearch /><input value={query} aria-label="查找候选镜头" maxLength={120} placeholder="描述想要的画面"
            onChange={e => { searchId.current++; setBusy(false); setQuery(e.target.value); setResults([]) }} />
          <button disabled={busy} title="查找镜头">{busy ? <LoaderCircle className="spin" /> : <Search />}</button>
        </form>
        <div className="altLabel">{busy ? '正在匹配画面…' : results.length ? '点击候选片段预览 · 按相似度排序' : '选择原片，或输入描述搜索片段'}</div>
        <div className="altList">{displayed.map((c, i) => {
          const m = media.find(m => m.id === c.media)!
          return <button className={'result' + (same(c, clip) ? ' picked' : '')} key={i}
            aria-label={'候选 ' + (i + 1) + ' ' + m.name} onClick={() => choose(c)}>
            <Thumb pid={pid} media={m} frame={(c.start + c.end) / 2} />
            <span><b>{m.name}</b><small className="mono">{time(c.start, 1)} – {time(c.end, 1)}</small></span>
            {same(c, clip) ? <Check /> : c.warning && <CircleAlert className="warning" aria-label={warn[c.warning]} />}
          </button>
        })}</div>
      </div>}
    </div>
    {error && <p className="formError">{error}</p>}
    <div className="modalFoot">
      <button className="secondary" onClick={() => { setShow(!show); if (!show && !results.length) void search() }}>
        {show ? <Scissors /> : <ArrowLeftRight />}{show ? '只看选段' : '查找替换'}
      </button>
      <button className="primary" disabled={busy} onClick={() => apply({ ...clip, id: previous?.id || newId() })}>
        <Check />{previous ? '应用修改' : '加入时间线'}
      </button>
    </div>
  </Modal>
}

function TimeInput({ label, frame, set }: { label: string; frame: number; set: (v: number) => void }) {
  const [value, setValue] = useState<string>()
  return <input aria-label={label} type="number" min={0} step={0.1} value={value ?? (frame / FPS).toFixed(3)}
    onChange={e => setValue(e.target.value)} onBlur={() => {
      if (value && Number.isFinite(Number(value))) set(Math.round(Number(value) * FPS))
      setValue(undefined)
    }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}
