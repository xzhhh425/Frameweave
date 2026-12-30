import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, CheckCheck, ChevronDown, CircleAlert, CircleHelp, Download, FilePlus2, FolderOpen, HardDrive,
  LoaderCircle, MonitorSmartphone, Pencil, Plus, RotateCcw, Trash2, Upload, X,
} from 'lucide-react'
import {
  api, clamp, Clip, Edit, exportList, Job, length, locate, Media, message, MIN, move, newId,
  Notice, Plan, Project, Summary,
} from './core'
import { useEditing, useJobs, usePlayer, useProjectSync } from './state'
import { DevicesDialog, Pairing, Session } from './Devices'
import { Director } from './Director'
import { cropGeometry, Framing } from './Framing'
import { Preview } from './Preview'
import { Timeline } from './Timeline'
import { Storyboard } from './Storyboard'
import { Composer, CutDialog, CutTarget } from './Cutting'
import { ExportDialog, Help, NameDialog, SoundDialog } from './Dialogs'
import { FormError, IconButton, Modal } from './shared'

type Popup = 'frame' | 'director' | 'script' | 'help' | 'export' | 'new' | 'rename' | 'discard' | 'delete' | 'music' | 'cut' | 'devices' | 'conflict' | null

export function App() {
  const [project, setProject] = useState<Project | null>(null)
  const [list, setList] = useState<Summary[]>([])
  const [session, setSession] = useState<Session>({ director: false, device: 'host', sharing: '' })
  const [fatal, setFatal] = useState('')
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null)
  const timer = useRef<number>(0)
  const [epoch, setEpoch] = useState(0)
  const notify: Notice = useCallback((message, error) => {
    setToast({ message, error })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), error ? 6000 : 3000)
  }, [])

  async function load(value?: Project | string) {
    const current = await api<Session>('status')
    if (current.device === 'locked') {
      setSession(current)
      setProject(null)
      return
    }
    const all = await api<Summary[]>('projects')
    if (!all.length) throw new Error('工程已不可用，请在电脑上重新共享。')
    const id = typeof value === 'string' ? value : localStorage.getItem('lastProject')
    const selected = typeof value === 'object' ? value : await api<Project>('projects/' +
      (all.find(p => p.id === id)?.id || all[0].id))
    setList(all)
    setSession(current)
    setProject(selected)
    setEpoch(n => n + 1)
    localStorage.setItem('lastProject', selected.id)
  }
  useEffect(() => { load().catch(e => setFatal(message(e))) }, [])

  if (session.device === 'locked') return <Pairing connected={load} />
  if (!project) return <main className="loading">
    <img src="/mark.svg" alt="" /><b>帧序</b>
    {fatal ? <><span>{fatal}</span><button className="secondary" onClick={() => location.reload()}>重新连接</button></>
      : <span>正在载入本地工作区…</span>}
  </main>
  return <>
    <Editor project={project} key={epoch} list={list} session={session} notify={notify} load={load} />
    {toast && <button className={'toast' + (toast.error ? ' fail' : '')} role="status" onClick={() => setToast(null)}>
      {toast.error ? <CircleAlert /> : <Check />}{toast.message}<X />
    </button>}
  </>
}

interface Props {
  project: Project; list: Summary[]; session: Session; notify: Notice; load: (value?: string | Project) => Promise<void>
}

function Editor({ project, list, session, notify, load }: Props) {
  const pid = project.id
  const path = 'projects/' + pid
  const { director } = session
  const paired = session.device === 'paired'
  const [sharing, setSharing] = useState(session.sharing)
  const { doc, edit, status, flush, revision, travel, canUndo, canRedo, receive } = useEditing(project, notify)
  const [media, setMedia] = useState(project.media)
  const mediaMap = useMemo(() => new Map(media.map(m => [m.id, m])), [media])
  const [assets, setAssets] = useState(!project.doc.clips.length)
  const [showTrack, setShowTrack] = useState(false)
  useEffect(() => {
    const tabs = matchMedia('(max-height: 610px), (max-width: 820px) and (max-height: 740px)')
    const reset = () => { if (!tabs.matches) setShowTrack(false) }
    tabs.addEventListener('change', reset)
    return () => tabs.removeEventListener('change', reset)
  }, [])
  const [menu, setMenu] = useState(false)
  const [popup, setPopup] = useState<Popup>(null)
  const [cut, setCut] = useState<CutTarget>({ index: -1 })
  const [discard, setDiscard] = useState<Media>()
  const [sending, setSending] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [result, setResult] = useState<Job | null>(null)
  const [formError, setFormError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const menuBox = useRef<HTMLDivElement>(null)
  const dragDepth = useRef(0)
  const { clips } = doc
  const total = length(clips)
  const player = usePlayer(total)
  const { frame, pause, seek } = player
  const { index, clip, start } = locate(clips, frame)
  const activeMedia = clip && mediaMap.get(clip.media)
  const canReframe = activeMedia && cropGeometry(activeMedia, doc.ratio).fraction < 0.999
  const { jobs, watch, cancel } = useJobs(pid, job => {
    if (job.kind === 'import' && job.result?.media) {
      const item = job.result.media
      setMedia(prev => prev.some(m => m.id === item.id) ? prev : [...prev, item])
      notify(job.result.duplicate ? '这条视频已在素材库中' : '已分析 ' + item.name + '，可按画面搜索')
    } else if (job.kind === 'director' && job.result?.plan) {
      setPlan(job.result.plan)
      if (popup !== 'director') notify('分镜方案已就绪，点击「核对分镜」查看')
    } else if (job.kind === 'export') {
      setResult(job)
      notify('导出完成，点击「下载视频」保存成片')
    }
  }, (info, failure) => {
    if (failure && popup) setFormError(info)
    else notify(info, failure)
  })
  const planning = jobs.find(j => j.kind === 'director')
  const exporting = jobs.find(j => j.kind === 'export')
  const importing = jobs.filter(j => j.kind === 'import')
  const busy = !!jobs.length || !!sending
  const syncing = paired || sharing === pid
  const canSync = syncing && status === 'saved' && !busy && !popup && !player.playing
  const offline = useProjectSync(pid, canSync, revision.current, media.length, update => {
    if (!paired && !update.sharing) setSharing('')
    const next = update.project
    if (!next) return
    const changed = next.revision !== revision.current
    if (!receive(next)) return
    if (changed) {
      player.seek(Math.min(frame, length(next.doc.clips)))
      setPlan(null)
      setResult(null)
    }
    if (next.media.length !== media.length || next.media.some((m, i) => m.id !== media[i].id)) {
      setMedia(next.media)
      setPlan(null)
    }
  })

  function open(value: Popup) {
    pause()
    setMenu(false)
    setPopup(value)
    setFormError('')
  }
  function close() { open(null) }
  function choose() {
    pause()
    input.current?.click()
  }
  function compose(mode: 'script' | 'director' = 'script') {
    if (!media.length) {
      setAssets(true)
      setShowTrack(false)
      notify('请先导入视频，完成画面分析后就可以编写脚本。', true)
      return
    }
    open(mode)
  }
  function jump(i: number, items = clips) {
    seek(length(items.slice(0, Math.max(0, i))))
  }
  function update(items: Clip[], i: number) {
    const script = items.map(item => item.query).join('\n')
    edit({ clips: items, script: items.length && items.length <= 32 ? script : doc.script })
    jump(clamp(i, 0, items.length - 1), items)
  }
  function inspect(i: number, replace: boolean) {
    if (!clips[i]) return
    jump(i)
    setCut({ index: i, replace })
    open('cut')
  }
  function add(candidate?: Clip, item?: Media) {
    if (!media.length) { choose(); return }
    setCut({ index: -1, candidate, media: item })
    open('cut')
  }
  function applyCut(next: Clip) {
    const target = cut.index
    if (target < 0) update([...clips, next], clips.length)
    else update(clips.map((c, i) => i === target ? next : c), target)
    close()
    setAssets(false)
    setShowTrack(false)
  }
  function remove() {
    if (!clip) return
    update(clips.filter(c => c !== clip), index)
  }
  function split() {
    if (!clip) return
    const point = clip.start + frame - start
    if (point - clip.start < MIN || clip.end - point < MIN) {
      notify('请将播放头移到镜头内部，两端至少保留 0.2 秒。', true)
      return
    }
    const next = clips.slice()
    next.splice(index, 1, { ...clip, end: point }, { ...clip, id: newId(), start: point })
    update(next, index + 1)
  }
  function duplicate() {
    if (!clip) return
    const next = clips.slice()
    next.splice(index + 1, 0, { ...clip, id: newId() })
    update(next, index + 1)
  }
  function moveShot(from: number, to: number) {
    if (clips[from] && clips[to] && from !== to) update(move(clips, from, to), to)
  }
  function history(back: boolean) {
    pause()
    travel(back)
  }
  function applyEdit(patch: Partial<Edit>) {
    edit(patch)
    if (patch.clips) {
      setAssets(false)
      setShowTrack(false)
      setPlan(null)
      seek(0)
      const weak = patch.clips.filter(c => c.warning === 'weak').length
      notify(weak ? '已完成初剪，' + weak + ' 个弱匹配镜头待核对' : '已生成初剪，共 ' + patch.clips.length + ' 个镜头')
    }
    close()
  }
  async function upload(files: FileList) {
    if (!files.length) return
    const items = Array.from(files)
    setAssets(true)
    setShowTrack(false)
    pause()
    setSending(n => n + items.length)
    for (const item of items) {
      try {
        if (item.size > 2 * 1024 ** 3) throw new Error('单个视频不能超过 2 GiB。')
        const job = await api<Job>(path + '/imports?name=' + encodeURIComponent(item.name), 'POST', item)
        void watch(job)
      } catch (e) { notify(message(e), true) }
      finally { setSending(n => n - 1) }
    }
  }
  async function run(fn: () => Promise<void>) {
    setFormError('')
    try { await fn() }
    catch (e) { if (popup) setFormError(message(e)); else notify(message(e), true) }
  }
  async function create(name: string, demo = false) {
    await flush()
    const next = await api<Project>('projects', 'POST', { name, demo })
    await load(next)
  }
  async function removeItem() {
    await flush()
    if (popup === 'delete') {
      const rest = await api<Summary[]>(path + '?revision=' + revision.current, 'DELETE')
      await load(rest[0].id)
    } else if (discard) {
      const next = await api<Project>(path + '/media/' + discard.id + '?revision=' + revision.current, 'DELETE')
      await load(next)
    }
  }
  useEffect(() => {
    document.title = doc.name + ' · 帧序'
  }, [doc.name])
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!menuBox.current?.contains(e.target as Node)) setMenu(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  useEffect(() => {
    const commands = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false)
      if (popup || (e.target as HTMLElement)?.matches('input,textarea,select,[contenteditable]')) return
      const cmd = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      if (cmd && key === 'z') history(!e.shiftKey)
      else if (cmd && key === 'k') compose()
      else if (cmd && key === 'd') duplicate()
      else if (cmd) return
      else if (key === ' ') player.toggle()
      else if (key === 'arrowright') seek(Math.min(total, frame + (e.shiftKey ? 30 : 1)))
      else if (key === 'arrowleft') seek(frame - (e.shiftKey ? 30 : 1))
      else if (key === 's') split()
      else if (key === 'delete' || key === 'backspace') remove()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', commands)
    return () => window.removeEventListener('keydown', commands)
  })
  return <main className={'workspace' + (showTrack ? ' showTrack' : '')} onDragEnter={e => {
    if (e.dataTransfer.types.includes('Files')) { dragDepth.current++; setDragging(true) }
  }} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
    onDragLeave={e => {
      if (e.dataTransfer.types.includes('Files') && --dragDepth.current <= 0) setDragging(false)
    }} onDrop={e => {
      e.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      if (e.dataTransfer.files.length) void upload(e.dataTransfer.files)
    }}>
    <header className="appHeader">
      <div className="brand"><img src="/mark.svg" alt="" /><span>帧序</span></div>
      <i className="divider" />
      <div className="projectMenu" ref={menuBox}>
        <button aria-label="工程菜单" className="projectName" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <span>{doc.name}</span><ChevronDown />
        </button>
        {menu && <div className="popover">
          {!paired && <button onClick={() => open('new')}><FilePlus2 />新建工程</button>}
          <button onClick={() => open('rename')}><Pencil />重命名</button>
          {!paired && <button onClick={() => run(() => create('逐浪海岸 · 示例', true))}><RotateCcw />新建示例副本</button>}
          <button onClick={() => open('devices')}><MonitorSmartphone />连接设备与安装</button>
          <button className="compactGuide" onClick={() => open('help')}><CircleHelp />使用指南</button>
          <div className="menuLabel">{paired ? '共享工程' : '本机工程'}</div>
          <div className="projectList">{list.map(item => <button key={item.id} disabled={item.id === pid}
            onClick={() => run(async () => { await flush(); await load(item.id) })}>
            <FolderOpen /><span>{item.id === pid ? doc.name : item.name}</span>
            {item.id === pid && <Check />}</button>)}</div>
          {!paired && list.length > 1 && <button className="dangerText" disabled={busy || sharing === pid} onClick={() => open('delete')}><Trash2 />删除当前工程</button>}
        </div>}
      </div>
      {project.demo && <span className="example">示例</span>}
      {status === 'conflict' ? <button className="dangerText saveIssue" onClick={() => open('conflict')}>处理冲突</button>
        : status === 'failed' ? <button className="dangerText saveIssue" onClick={() => run(flush)}>重试保存</button>
        : offline && syncing ? <button className="dangerText saveIssue" onClick={() => run(() => load(pid))}>重新连接</button>
        : <span className="saved">{status === 'saved' ? <CheckCheck /> : <LoaderCircle className="spin" />}
          <span>{status === 'saved' ? '已保存' : '保存中…'}</span></span>}
      <div className="spacer" />
      <span className="local" title="AI 在剪辑主机上运行，视频和脚本保存在主机"><i />
        {paired ? '已连接主机' : sharing === pid ? '工程共享中' : '本地 AI 就绪'}</span>
      <IconButton label="连接设备" className={'devicesButton' + (paired || sharing ? ' on' : '')}
        onClick={() => open('devices')}><MonitorSmartphone /></IconButton>
      <IconButton label="使用指南" onClick={() => open('help')}><CircleHelp /></IconButton>
      <i className="divider rightDivide" />
      <button className="secondary importButton" aria-label="导入素材" onClick={choose}><Plus /><span>导入素材</span></button>
      <button className="primary exportButton" disabled={!clips.length && !exporting && !result}
        onClick={() => open('export')}>
        {exporting ? <LoaderCircle className="spin" /> : <Download />}
        {exporting ? Math.floor(exporting.progress * 100) + '%' : result ? '下载视频' : '导出视频'}
      </button>
      <input type="file" ref={input} data-testid="upload" hidden accept="video/*,.mkv,.m4v,.avi,.ts" multiple
        onChange={e => { if (e.target.files) void upload(e.target.files); e.target.value = '' }} />
    </header>
    <div className="workArea">
      <Storyboard pid={pid} media={media} doc={doc} active={index} assets={assets}
        setAssets={next => { setAssets(next); setShowTrack(false) }} paired={paired}
        showTrack={showTrack} openTrack={() => setShowTrack(true)}
        jump={jump} moveShot={moveShot} inspect={inspect} compose={() => compose()} director={director}
        direct={() => compose('director')} planStage={planning ? '编排中…' : plan ? '核对分镜' : undefined} add={add} choose={choose}
        discard={item => { setDiscard(item); open('discard') }} openMedia={m => add(undefined, m)}
        notify={notify} jobs={importing} cancel={cancel} sending={sending} />
      <Preview pid={pid} doc={doc} player={player} reframe={canReframe ? () => open('frame') : undefined}
        changeRatio={ratio => edit({ ratio })} jump={jump}
        empty={media.length ? () => compose(director ? 'director' : 'script') : choose} hasMedia={!!media.length} />
    </div>
    <Timeline pid={pid} doc={doc} media={mediaMap} player={player} edit={edit} jump={jump} moveShot={moveShot}
      canUndo={canUndo} canRedo={canRedo} history={history} cut={split} remove={remove} duplicate={duplicate}
      music={() => open('music')} inspect={inspect} />
    {dragging && <div className="fileDrop"><Upload />松开以导入本地视频</div>}
    <FormError.Provider value={formError}>
    {popup === 'devices' && <DevicesDialog pid={pid} name={doc.name} paired={paired} close={close}
      onSharing={setSharing} disconnect={() => run(async () => {
        await flush()
        await api('pair', 'DELETE')
        await load()
      })} />}
    {popup === 'conflict' && <Modal className="smallDialog conflict" title="另一端已修改工程" icon={<CircleAlert />} onClose={close}>
      <p className="hint">为避免覆盖，已暂停保存。可先下载这台设备的镜头清单。载入主机版本会放弃这里尚未保存的修改。</p>
      <div className="modalFoot">
        <button className="secondary" onClick={() => exportList(doc, media)}>下载本地清单</button>
        <button className="primary" onClick={() => run(() => load(pid))}>载入主机版本</button>
      </div>
    </Modal>}
    {popup === 'frame' && clip && activeMedia && <Framing pid={pid} clip={clip} media={activeMedia} ratio={doc.ratio}
      close={close} apply={next => {
        edit({ clips: clips.map(c => c.id === next.id ? next : c) })
        close()
      }} />}
    {popup === 'director' && <Director pid={pid} media={media} doc={doc} job={planning} plan={plan}
      apply={applyEdit} reset={() => setPlan(null)} close={close} cancel={cancel}
      start={(idea, seconds, excluded) => run(async () => {
        setFormError('')
        const job = await api<Job>(path + '/plan', 'POST', { idea, seconds, excluded })
        void watch(job)
      })} />}
    {popup === 'script' && <Composer doc={doc} pid={pid} media={media} close={close} apply={applyEdit} />}
    {popup === 'cut' && <CutDialog target={cut} doc={doc} pid={pid} media={media} close={close} apply={applyCut} />}
    {popup === 'music' && <SoundDialog doc={doc} close={close} apply={applyEdit} />}
    {popup === 'help' && <Help close={close} director={director} />}
    {popup === 'export' && <ExportDialog doc={doc} media={media} job={exporting} result={result}
      start={resolution => run(async () => {
        await flush()
        const job = await api<Job>(path + '/exports', 'POST', { doc, resolution })
        void watch(job)
      })} cancel={cancel} close={() => { setResult(null); close() }} />}
    {(popup === 'new' || popup === 'rename') && <NameDialog mode={popup} name={doc.name} close={close}
      submit={name => run(async () => { if (popup === 'new') await create(name); else applyEdit({ name }) })} />}
    {(popup === 'delete' || popup === 'discard') && <Modal className="smallDialog" title={popup === 'delete' ? '删除工程？' : '移除素材？'}
      icon={<HardDrive />} onClose={close}>
      <p className="hint">{popup === 'delete' ? '这会删除「' + doc.name + '」的素材副本、时间线和本地导出缓存。' :
        '将从本工程移除「' + discard?.name + '」和引用它的所有镜头。'}原文件不受影响，此操作无法撤销。</p>
      <div className="modalFoot"><button className="secondary" onClick={close}>取消</button>
        <button className="danger" disabled={busy} onClick={() => run(removeItem)}>确认删除</button></div>
    </Modal>}
    </FormError.Provider>
  </main>
}
