import { useEffect, useState } from 'react'
import { ArrowRight, Check, CircleAlert, Download, LoaderCircle, MonitorSmartphone, RefreshCw, Unplug } from 'lucide-react'
import { api, message } from './core'
import { Modal } from './shared'

export interface Session {
  director: boolean
  device: 'host' | 'locked' | 'paired'
  sharing: string
}

interface Link {
  addresses: Record<string, string>
  secure: boolean
  project: string
  address: string
  url: string
  qr: string
  code: string
  seconds: number
  count: number
}

interface InstallEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let invitation: InstallEvent | null = null
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  invitation = event as InstallEvent
  window.dispatchEvent(new Event('install-ready'))
})

function Installation() {
  const [ready, setReady] = useState(!!invitation)
  const [installed, setInstalled] = useState(matchMedia('(display-mode: standalone)').matches)
  const [error, setError] = useState('')
  useEffect(() => {
    const update = () => setReady(true)
    const done = () => { invitation = null; setInstalled(true) }
    window.addEventListener('install-ready', update)
    window.addEventListener('appinstalled', done)
    return () => {
      window.removeEventListener('install-ready', update)
      window.removeEventListener('appinstalled', done)
    }
  }, [])

  async function install() {
    if (!invitation) return
    const prompt = invitation
    invitation = null
    setReady(false)
    try { await prompt.prompt() }
    catch { setError('请改用浏览器菜单安装。') }
  }
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const guide = appleMobile ? '在 Safari 中轻点「分享」→「添加到主屏幕」，以 Web App 方式打开。'
    : '打开 Chrome 或 Edge 菜单，选择「安装帧序」或「将此站点作为应用安装」。'
  return <div className="installation">
    <strong>{installed ? <><Check />已在独立窗口中运行</> : <><Download />安装帧序</>}</strong>
    {!installed && <p className="hint">{window.isSecureContext ? guide :
      '此局域网地址可在浏览器编辑。安装完整版需要主机配置受信任的 HTTPS 证书，或在电脑上使用 localhost。'}</p>}
    {ready && !installed && <button className="secondary" onClick={install}>安装客户端</button>}
    <p className="hint">{error || 'AI 和视频处理在电脑上运行，使用时请保持主机在线。'}</p>
  </div>
}

export function Pairing({ connected }: { connected: () => Promise<void> }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <main className="pairPage">
    <div className="pairBox">
      <div className="brand"><img src="/mark.svg" alt="" /><span>帧序</span></div>
      <h1>连接剪辑主机</h1>
      <p className="hint">在电脑上打开「连接设备」，输入那里显示的六位配对码。</p>
      <form onSubmit={async e => {
        e.preventDefault()
        if (code.length !== 6 || busy) return
        setBusy(true)
        setError('')
        try {
          await api('pair', 'POST', { code })
          await connected()
        } catch (err) { setError(message(err)); setCode('') }
        finally { setBusy(false) }
      }}>
        <input aria-label="配对码" placeholder="000000" inputMode="numeric" autoComplete="one-time-code"
          maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/[^0-9]/g, ''))} />
        <button className="primary" disabled={code.length !== 6 || busy}>
          {busy ? <LoaderCircle className="spin" /> : <ArrowRight />}进入工程
        </button>
      </form>
      {error && <p className="formError" role="alert">{error}</p>}
      {!window.isSecureContext && <p className="hint risk"><CircleAlert />当前为明文连接，仅限可信的私人网络。</p>}
      <Installation />
    </div>
  </main>
}

function ShareProject({ pid, name, onSharing }: {
  pid: string; name: string; onSharing: (id: string) => void
}) {
  const [link, setLink] = useState<Link>()
  const [address, setAddress] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (busy) return
    let gone = false
    let timer = 0
    async function refresh() {
      try {
        const data = await api<Link>('devices')
        if (gone) return
        setLink(data)
        setAddress(current => data.address || current || Object.keys(data.addresses)[0] || '')
        onSharing(data.project)
        if (data.project) timer = window.setTimeout(refresh, 2500)
      } catch (e) { if (!gone) setError(message(e)) }
    }
    void refresh()
    return () => { gone = true; clearTimeout(timer) }
  }, [busy, onSharing])

  async function change(open: boolean) {
    setBusy(true)
    setError('')
    try {
      const next = open
        ? await api<Link>('devices', 'POST', { project: pid, address, allow_http: accepted })
        : await api<Link>('devices', 'DELETE')
      setLink(next)
      onSharing(next.project)
      if (!open) setAccepted(false)
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  const shared = link?.project === pid
  return <>
    {link && (!link.project ? <>
      <h3>在手机或平板上继续剪辑</h3>
      <p className="hint">仅共享「{name}」。配对设备可以预览、导入、编辑和导出，无法删除工程或素材文件。</p>
      {address ? <label className="field">主机局域网地址
        <select value={address} onChange={e => setAddress(e.target.value)}>
          {Object.entries(link.addresses).map(([ip, label]) =>
            <option value={ip} key={ip}>{ip} · {label}</option>)}
        </select>
      </label> : <p className="hint risk">没有可用的局域网地址，请接入 Wi-Fi 后重新打开。</p>}
      {!link.secure && address && <label className="trust">
        <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />
        <span>我信任当前私人网络，允许通过 HTTP 明文传输配对码和视频。公共 Wi-Fi 上请勿开启。</span>
      </label>}
      <button className="primary wideButton" disabled={!address || busy || (!link.secure && !accepted)}
        onClick={() => change(true)}><MonitorSmartphone />开启工程共享</button>
    </> : <>
      <h3>{shared ? '已共享「' + name + '」' : '另一工程正在共享'}</h3>
      {shared ? <>
        <p className="hint">在同一网络下扫码或输入地址，再填配对码。每个码可连接一台设备。</p>
        <div className="pairDetails">
          <img src={link.qr} alt="共享工程连接二维码" />
          <div><span className="hint">{link.count} 台设备已配对</span>
            {link.code ? <>
              <b className="mono" aria-label="一次性配对码">{link.code}</b>
              <span className="hint">约 {Math.ceil(link.seconds / 60)} 分钟内有效</span>
            </> : <span className="hint">配对码已使用或到期</span>}
            <button onClick={() => change(true)} disabled={busy}><RefreshCw />生成新码</button>
          </div>
        </div>
        <div className="shareUrl mono">{link.url}</div>
        <p className="hint">先等一端保存完成，再换设备继续。配对最长 8 小时，关闭共享会断开所有设备。</p>
      </> : <p className="hint">要共享当前工程，请先结束原有共享。已配对的设备将断开。</p>}
      <button className="secondary wideButton" disabled={busy} onClick={() => change(false)}>
        <Unplug />结束共享</button>
    </>)}
    {!link && !error && <p className="hint">正在获取可用网络…</p>}
    {error && <p role="alert" className="formError">{error}</p>}
  </>
}

interface Props {
  pid: string; name: string; paired: boolean; onSharing: (id: string) => void
  close: () => void; disconnect: () => void
}

export function DevicesDialog({ pid, name, paired, close, onSharing, disconnect }: Props) {
  return <Modal title="连接设备" icon={<MonitorSmartphone />} className="devices smallDialog" onClose={close}>
    {paired ? <>
      <h3>已连接「{name}」</h3>
      <p className="hint">素材会传到剪辑主机，修改也会保存到那里。切换设备前请等待保存完成。</p>
      <button className="secondary wideButton" onClick={disconnect}><Unplug />断开本设备</button>
    </> : <ShareProject pid={pid} name={name} onSharing={onSharing} />}
    <Installation />
  </Modal>
}
