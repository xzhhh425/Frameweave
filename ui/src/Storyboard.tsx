import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowLeftRight, ArrowUp, Check, CircleAlert, CirclePlus, Clapperboard, FileVideo, FolderOpen,
  GripVertical, PanelsTopLeft, Plus, Search, Sparkles, SquarePen, Trash2, Upload, WandSparkles, X,
} from 'lucide-react'
import {
  Clip, duration, Edit, findShots, FPS, Job, length, Media, message, newId, Notice, pad, seconds, time, warn,
} from './core'
import { Bar, IconButton, Thumb } from './shared'

interface Props {
  pid: string; media: Media[]; doc: Edit; active: number; director: boolean; direct: () => void; planStage?: string
  assets: boolean; setAssets: (v: boolean) => void
  paired: boolean; showTrack: boolean; openTrack: () => void
  jump: (idx: number) => void; moveShot: (from: number, to: number) => void
  inspect: (idx: number, replace: boolean) => void; compose: () => void
  add: (c?: Clip) => void; choose: () => void; discard: (m: Media) => void
  openMedia: (m: Media) => void
  notify: Notice; jobs: Job[]; cancel: (id: string) => void; sending: number
}

export function Storyboard(props: Props) {
  const { pid, doc, media, active, assets, setAssets, jump, moveShot, inspect, compose, add,
    jobs, sending, cancel } = props
  const { clips } = doc
  const [dragTo, setDragTo] = useState(-1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!assets) list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, assets, props.showTrack])

  return <aside className="sidebar">
    <nav className="tabs" aria-label="编辑面板">
      <button aria-pressed={!assets && !props.showTrack} onClick={() => setAssets(false)}>
        <Sparkles />AI 分镜
      </button>
      <button aria-pressed={assets && !props.showTrack} onClick={() => setAssets(true)}>
        <FolderOpen />素材库<span className="badge">{media.length}</span>
      </button>
      <button className="trackTab" aria-pressed={props.showTrack} onClick={props.openTrack}>
        <PanelsTopLeft />时间线
      </button>
    </nav>
    <div className="panelBody">
      {(sending > 0 || jobs.length > 0) && <div className="joblist">{jobs.map(j =>
        <div key={j.id} className="job"><div><span>{j.title}</span>{j.stage} · {Math.round(j.progress * 100)}%
          <IconButton label={'取消导入 ' + j.title} onClick={() => cancel(j.id)}><X /></IconButton></div>
          <Bar value={j.progress} /></div>)}
        {sending > 0 && <div className="job">正在拷贝 {sending} 个文件…</div>}
      </div>}
      {assets ? <Library {...props} /> : <>
        <div className="panelMeta">
          <span>{clips.length} 个镜头 <span className="dot">·</span> {seconds(length(clips))}</span>
          <button onClick={() => add()}><Plus />添加镜头</button>
        </div>
        <div className="shotList" ref={list}>
          {clips.map((clip, i) => {
            const item = media.find(m => m.id === clip.media)!
            return <div key={clip.id} className={'shot' + (active === i ? ' active' : '') + (dragTo === i ? ' drop' : '')}
              data-testid="shot" draggable onDragStart={e => {
                e.dataTransfer.setData('application/x-shot', String(i))
                e.dataTransfer.effectAllowed = 'move'
              }} onDragOver={e => { e.preventDefault(); setDragTo(i) }} onDragEnd={() => setDragTo(-1)}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragTo(-1) }}
              onDrop={e => {
                e.preventDefault()
                setDragTo(-1)
                const from = e.dataTransfer.getData('application/x-shot')
                if (from) moveShot(Number(from), i)
              }}>
              <button title="定位镜头，双击精剪" className="shotMain" aria-current={active === i}
                onClick={() => jump(i)} onDoubleClick={() => inspect(i, false)}>
                <span className="order mono"><span>{pad(i + 1)}</span><GripVertical /></span>
                <Thumb pid={pid} media={item} frame={(clip.start + clip.end) / 2} />
                <span className="shotText">
                  <b title={clip.query}>{clip.query}</b>
                  <span className="shotMeta">
                    <span className="mono">{(duration(clip) / FPS).toFixed(1)}s</span>
                    <span className="dot">·</span>
                    {clip.warning ? <span className="warning"><CircleAlert />{warn[clip.warning]}</span>
                      : <span title={item.name}>{item.name}</span>}
                  </span>
                </span>
              </button>
              {active === i && <div className="ordering">
                <IconButton label="镜头前移" disabled={i === 0} onClick={() => moveShot(i, i - 1)}><ArrowUp /></IconButton>
                <IconButton label="镜头后移" disabled={i === clips.length - 1} onClick={() => moveShot(i, i + 1)}><ArrowDown /></IconButton>
              </div>}
              <IconButton label={'替换镜头 ' + (i + 1)} onClick={() => inspect(i, true)}><ArrowLeftRight /></IconButton>
            </div>
          })}
          {!clips.length && <div className="emptyList"><Clapperboard /><b>还没有分镜</b>
            <p>每行写一个画面，AI 会从素材中找出对应片段，按顺序排进时间线。</p></div>}
        </div>
      </>}
    </div>
    <div className={'sidebarFooter' + (props.director ? ' dualAction' : '')}>
      {props.director ? <>
        <button className="secondary" title="编辑分镜脚本 (⌘ K)" aria-label="编辑分镜脚本" onClick={compose}>
          <SquarePen />编辑脚本
        </button>
        <button className="primary" onClick={props.direct}>
          <Sparkles />{props.planStage || '一句话剪辑'}
        </button>
      </> : <button className="action" onClick={compose}>
        <WandSparkles />{clips.length ? '编辑分镜脚本' : 'AI 生成初剪'}<kbd>⌘ K</kbd>
      </button>}
    </div>
  </aside>
}

function Library({ pid, media, notify, choose, discard, add, openMedia, doc, paired }: Props) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Clip[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [terms, setTerms] = useState('')
  async function search() {
    if (!query.trim()) { setHits(null); return }
    setBusy(true)
    try {
      const results = await findShots(pid, [query.trim()], doc.seconds * FPS)
      setTerms(query.trim())
      setHits(results.alternatives[0])
    } catch (e) { notify(message(e), true) } finally { setBusy(false) }
  }
  return <>
    <form className="searchBox" onSubmit={e => { e.preventDefault(); void search() }}>
      <button type="submit" aria-label="开始搜索" disabled={busy || !query.trim()}><Search /></button>
      <input placeholder="输入想找的画面" aria-label="搜索画面" enterKeyHint="search" maxLength={120} disabled={busy || !media.length}
        value={query} onChange={e => { setQuery(e.target.value); if (!e.target.value) setHits(null) }} />
      {query && <IconButton label="清空搜索" onClick={() => { setQuery(''); setHits(null) }}><X /></IconButton>}
    </form>
    <div className="library">
      {hits && <div className="resultsTitle">{hits[0]?.warning === 'weak' ? '未发现强匹配，以下仅供参考' : '按画面相似度排序'} · {terms}</div>}
      {busy ? <div className="emptyList">正在比对画面…</div> : hits ?
        hits.map(c => {
          const m = media.find(item => item.id === c.media)
          return m && <button className="result" key={c.id} onClick={() => add(c)}>
            <Thumb pid={pid} media={m} frame={(c.start + c.end) / 2} />
            <span><b>{m.name}</b><small className="mono">{time(c.start, 1)} – {time(c.end, 1)}</small></span>
            <CirclePlus />
          </button>
        }) : <div className="mediaGrid">
          {media.map(m => <div className="mediaItem" key={m.id}>
            <button className="mediaCover" title={'预览 ' + m.name} onClick={() => openMedia(m)}>
              <Thumb pid={pid} media={m} frame={Math.min(40, Math.floor(m.frames / 3))}>
                <span className="coverTime mono">{time(m.frames, 1)}</span>
                {doc.clips.some(c => c.media === m.id) && <span className="check"><Check /></span>}
              </Thumb>
            </button>
            <div><span title={m.name}>{m.name}</span>
              {!paired && <IconButton label={'移除素材 ' + m.name} onClick={() => discard(m)}><Trash2 /></IconButton>}</div>
            <IconButton className="addAsset" label={'添加到时间线 ' + m.name}
              onClick={() => add({ id: newId(), media: m.id, start: 0, end: m.frames, query: m.name.slice(0, 120), score: null, warning: null })}>
              <Plus />
            </IconButton>
          </div>)}
          <button className={'importTile' + (!media.length ? ' large' : '')} onClick={choose}>
            {media.length ? <Plus /> : <Upload />}导入素材
            {!media.length && <small>支持 MP4、MOV、WebM、MKV、AVI</small>}
          </button>
        </div>}
      {!media.length && <div className="localHint"><FileVideo />仅在剪辑主机保存副本，不会修改原文件</div>}
    </div>
  </>
}
