import { useEffect, useState } from 'react'
import { Copy, Check, KeyRound, Eye, EyeOff, Globe, ChevronDown, ChevronRight, Terminal, FolderOpen, RefreshCw } from 'lucide-react'
import { useLocalApiStore } from '../../stores/localApiStore'
import {
  localApiBaseUrl, anthropicBaseUrl, claudeCodeEnvSnippet, codexCliEnvSnippet, responsesCurlSnippet, curlBeispiel, clientFelder, reichweiteText, kannStarten, pruefePort,
  corsText, nutzungZeilen, ohneZahlenText, clientAnleitung, type LocalApiNutzung,
} from '../../lib/local-api'
import { backendCall, isTauri } from '../../api/backend'
import { InlineToggle } from './InlineToggle'
import { HINWEIS_TEXT } from '../../lib/hinweis'

/**
 * Die lokale Modell-API zum Ein- und Ausschalten.
 *
 * Die Rechnerei steht in lib/local-api.ts, damit sie geprueft ist — hier steht
 * nur, was man sieht.
 *
 * SICHTBARER TEXT IST ENGLISCH. Das musste ich mir am 02.09.2026 selbst
 * beibringen: dieses Panel war die EINZIGE Stelle im ganzen Projekt mit
 * deutscher Oberflaeche, und es ist mir erst aufgefallen, als ich die App im
 * Browser aufgemacht und hingesehen habe. Kein Test dieses Hauses rendert ein
 * `.tsx`, also hat keiner es gemeldet — 8.671 gruene Tests und trotzdem ein
 * Panel in der falschen Sprache. Kommentare und Bezeichner bleiben deutsch,
 * das ist Hausstil; was der Nutzer liest, nicht. Beispielmodell in der curl-Zeile ist bewusst ein
 * qualifizierter Name: wer ihn kopiert, lernt die Namensform gleich mit.
 */
export function LocalApiSettings() {
  const { port, lan, token, corsOrigins, mitLuStarten, laeuft, fehler, setPort, setLan, setCors, setMitLuStarten, neuesToken, starten, stoppen, auffrischen } = useLocalApiStore()
  const [zeigeToken, setZeigeToken] = useState(false)
  const [kopiert, setKopiert] = useState<string | null>(null)
  const [claudeShell, setClaudeShell] = useState<'pwsh' | 'bash'>('pwsh')
  const [anleitungOffen, setAnleitungOffen] = useState(false)
  const [detectedClis, setDetectedClis] = useState<Array<{ id: string; label: string; protocol: string; installed: boolean }>>([])
  const [cliCwd, setCliCwd] = useState('')
  const [cliModel, setCliModel] = useState('lu/<model>')
  const [cliMsg, setCliMsg] = useState<string | null>(null)
  const [cliLoading, setCliLoading] = useState(false)
  // Der Rohtext bleibt lokal: gespeichert wird nur, was die Pruefung
  // uebersteht. Sonst stuende in der Datei eine Freigabe, die nie greift.
  const [corsRoh, setCorsRoh] = useState(corsOrigins.join(', '))

  useEffect(() => { auffrischen() }, [auffrischen])

  const scanClis = async () => {
    if (!isTauri()) return
    setCliLoading(true)
    try {
      const list = await backendCall<Array<{ id: string; label: string; protocol: string; installed: boolean }>>('detect_coding_clis')
      setDetectedClis(list)
    } catch {
      setDetectedClis([])
    } finally {
      setCliLoading(false)
    }
  }

  useEffect(() => {
    void scanClis()
  }, [])

  // GH Discussion #4: what went through the API since it started.
  // Asked every three seconds while it runs and the panel is open.
  // Mit dem Zeitpunkt des Abrufs, damit "vor wie langem" nicht im Rendern rechnet.
  const [nutzung, setNutzung] = useState<{ u: LocalApiNutzung; jetzt: number } | null>(null)
  useEffect(() => {
    // Gestoppt: nichts fragen. Das Feld blendet sich ueber `laeuft` aus, und
    // ein Neustart holt sofort frische Zahlen.
    if (!laeuft) return
    let aus = false
    const holen = async () => {
      try {
        const u = await backendCall<LocalApiNutzung & { running?: boolean }>('local_api_usage')
        if (!aus) setNutzung(u.running === false ? null : { u, jetzt: Date.now() })
      } catch { /* die Zahlen sind Beiwerk, die API laeuft auch ohne */ }
    }
    void holen()
    const t = setInterval(holen, 3000)
    return () => { aus = true; clearInterval(t) }
  }, [laeuft])

  const base = localApiBaseUrl(port, lan)
  const anthBase = anthropicBaseUrl(port, lan)
  const startbar = kannStarten(token, port)
  const portUrteil = pruefePort(port)

  const kopiere = async (was: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setKopiert(was)
      setTimeout(() => setKopiert(null), 1400)
    } catch { /* ohne Zwischenablage bleibt der Text sichtbar */ }
  }

  return (
    <div className="space-y-3">
      <p className="t-micro text-gray-600">
        One unified OpenAI (/v1/chat/completions, /v1/responses) and Anthropic (/v1/messages) address for every local
        model on this machine: LU Engine, Ollama, LM Studio and Magnitude under a single URL. Works with Claude Code,
        Codex CLI, OpenCode, Cline and SillyTavern. It always needs the API key LU generates below, also on this machine.
      </p>

      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-medium">本地 API</div>
          <div className="t-micro text-gray-600">{reichweiteText(lan)}</div>
        </div>
        <button
          onClick={() => (laeuft ? stoppen() : starten())}
          disabled={!laeuft && !startbar.ok}
          data-testid="local-api-toggle"
          className={`px-3 py-1.5 rounded text-xs transition-colors ${
            laeuft
              ? 'bg-red-600/80 hover:bg-red-600 text-white'
              : startbar.ok
                ? 'bg-blue-600 hover:bg-blue-500 text-white'
                : 'bg-gray-700 text-gray-500 cursor-not-allowed'
          }`}
        >
          {laeuft ? '停止' : 'Start'}
        </button>
      </div>

      {/* Beide Zeilen halten den Start auf, also tragen sie denselben Ton: wer
          hier nichts tut, bekommt keine API. Frueher stand die obere in Gelb
          und die untere in Rot, obwohl beide dasselbe verlangen. */}
      {!startbar.ok && !laeuft && (
        <div className={`t-micro ${HINWEIS_TEXT.fehler}`}>{startbar.grund}</div>
      )}
      {fehler && <div className={`t-micro ${HINWEIS_TEXT.fehler}`}>{fehler}</div>}

      {laeuft && nutzung && (
        <div className="space-y-1" data-testid="local-api-usage">
          <div className="t-micro text-gray-500">自 API 启动以来</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
            {nutzungZeilen(nutzung.u, nutzung.jetzt).map(({ feld, wert }) => (
              <div key={feld} className={`flex items-center justify-between gap-2 ${feld === 'Last model' ? 'col-span-2' : ''}`}>
                <span className="t-micro text-gray-500">{feld}</span>
                <span className="t-mono text-gray-300 truncate" title={wert}>{wert}</span>
              </div>
            ))}
          </div>
          {ohneZahlenText(nutzung.u) && <div className="t-micro text-gray-600">{ohneZahlenText(nutzung.u)}</div>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="t-micro text-gray-500">
          Port
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(Number(e.target.value))}
            disabled={laeuft}
            className="mt-1 w-full bg-black/30 border border-white/10 rounded px-2 py-1 text-xs disabled:opacity-50"
          />
          {!portUrteil.ok && <span className={`block mt-1 ${HINWEIS_TEXT.fehler}`}>{portUrteil.grund}</span>}
        </label>
        <div className="t-micro text-gray-500">
          Reachable on the network
          <div className="mt-1">
            <InlineToggle
              enabled={lan}
              onChange={() => setLan(!lan)}
              label={lan ? 'LAN' : 'this machine only'}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="t-micro text-gray-500">随 LU 启动</div>
          <div className="t-micro text-gray-600">每次打开 LU 时按上述设置启动 API。当 LU 运行在服务器上时很有用。</div>
        </div>
        <InlineToggle
          enabled={mitLuStarten}
          onChange={() => setMitLuStarten(!mitLuStarten)}
          label={mitLuStarten ? 'on' : 'off'}
        />
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Globe className="w-3 h-3 text-gray-500" />
          <span className="t-micro text-gray-500">
            Browser access. Leave empty if no web page should use the API.
          </span>
        </div>
        <input
          value={corsRoh}
          onChange={(e) => { setCorsRoh(e.target.value); setCors(e.target.value) }}
          onBlur={() => setCorsRoh(corsOrigins.join(', '))}
          disabled={laeuft}
          placeholder="http://localhost:3000"
          className="w-full bg-black/30 border border-white/10 rounded px-2 py-1 t-mono text-xs disabled:opacity-50"
        />
        <div className="t-micro text-gray-600">{corsText(corsOrigins)}</div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <KeyRound className="w-3 h-3 text-gray-500" />
          <span className="t-micro text-gray-500">API 密钥。由 LU 生成，无需你选择。每个请求都需要它，本机发出的也一样：把它粘贴到你应用的 API 密钥栏。</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            readOnly
            type={zeigeToken ? 'text' : 'password'}
            value={token}
            placeholder="暂无"
            className="flex-1 bg-black/30 border border-white/10 rounded px-2 py-1 text-xs font-mono"
          />
          <button onClick={() => setZeigeToken((v) => !v)} className="p-1 text-gray-500 hover:text-gray-300" title={zeigeToken ? '隐藏' : '显示'}>
            {zeigeToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
          <button onClick={() => kopiere('token', token)} disabled={!token} className="p-1 text-gray-500 hover:text-gray-300 disabled:opacity-30" title="复制">
            {kopiert === 'token' ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button onClick={() => neuesToken()} disabled={laeuft} className="px-2 py-1 rounded t-micro bg-white/5 hover:bg-white/10 disabled:opacity-40">
            {token ? 'New' : 'Generate'}
          </button>
        </div>
      </div>

      {token && (
        <div className="space-y-2 pt-1">
          {clientFelder(base, token).map(({ feld, wert }) => (
            <div key={feld} className="flex items-center gap-2">
              <span className="w-16 shrink-0 t-micro text-gray-500">{feld}</span>
              <code className="flex-1 truncate bg-black/30 border border-white/10 rounded px-2 py-1 t-mono">
                {feld === 'API Key' && !zeigeToken ? '•'.repeat(16) : wert}
              </code>
              <button onClick={() => kopiere(feld, wert)} className="p-1 text-gray-500 hover:text-gray-300" title="复制">
                {kopiert === feld ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => kopiere('curl', curlBeispiel(base, token, 'ollama/smollm2:135m'))}
              className="t-micro text-blue-400 hover:text-blue-300"
            >
              {kopiert === 'curl' ? 'Copied' : 'Copy an example call (curl)'}
            </button>
          </div>

          <div className="mt-2 p-2.5 rounded border border-gray-200 dark:border-white/10 bg-black/5 dark:bg-black/25 space-y-2" data-testid="local-api-claude-code">
            <div className="flex items-center justify-between gap-2">
              <span className="t-micro font-medium text-gray-700 dark:text-gray-300">
                Claude Code / Anthropic (/v1/messages)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setClaudeShell('pwsh')}
                  className={`px-1.5 py-0.5 rounded t-micro ${claudeShell === 'pwsh' ? 'bg-blue-600 text-white' : 'bg-white/5 text-gray-500 hover:text-gray-300'}`}
                >
                  PowerShell
                </button>
                <button
                  type="button"
                  onClick={() => setClaudeShell('bash')}
                  className={`px-1.5 py-0.5 rounded t-micro ${claudeShell === 'bash' ? 'bg-blue-600 text-white' : 'bg-white/5 text-gray-500 hover:text-gray-300'}`}
                >
                  Bash
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-24 shrink-0 t-micro text-gray-500">Anthropic URL</span>
              <code className="flex-1 truncate bg-black/30 border border-white/10 rounded px-2 py-1 t-mono">
                {anthBase}
              </code>
              <button onClick={() => kopiere('anth-url', anthBase)} className="p-1 text-gray-500 hover:text-gray-300" title="复制">
                {kopiert === 'anth-url' ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => kopiere('claude-cmd', claudeCodeEnvSnippet(anthBase, token, cliModel || 'lu/<model>', claudeShell))}
                className="t-micro text-blue-400 hover:text-blue-300"
              >
                {kopiert === 'claude-cmd' ? '已复制 Claude Code 命令' : `复制 Claude Code 命令 (${claudeShell === 'pwsh' ? 'PowerShell' : 'Bash'})`}
              </button>
              <button
                type="button"
                onClick={() => kopiere('codex-cmd', codexCliEnvSnippet(base, token, cliModel || 'lu/<model>', claudeShell))}
                className="t-micro text-blue-400 hover:text-blue-300"
              >
                {kopiert === 'codex-cmd' ? '已复制 Codex CLI 命令' : '复制 Codex (/v1/responses) 命令'}
              </button>
              <button
                type="button"
                onClick={() => kopiere('resp-curl', responsesCurlSnippet(base, token, cliModel || 'lu/<model>'))}
                className="t-micro text-blue-400 hover:text-blue-300"
              >
                {kopiert === 'resp-curl' ? '已复制 /v1/responses 示例' : '复制 /v1/responses curl'}
              </button>
            </div>
          </div>

          {isTauri() && (
            <div className="mt-2 p-2.5 rounded border border-gray-200 dark:border-white/10 bg-black/5 dark:bg-black/25 space-y-2" data-testid="local-api-cli-launcher">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 t-micro font-medium text-gray-700 dark:text-gray-300">
                  <Terminal size={12} className="text-blue-400" />
                  一键拉起外部编程 CLI (自动注入本地网关)
                </span>
                <button
                  type="button"
                  onClick={() => void scanClis()}
                  disabled={cliLoading}
                  className="p-1 text-gray-500 hover:text-gray-300 disabled:opacity-40"
                  title="重新探测本机 CLI"
                >
                  <RefreshCw size={11} className={cliLoading ? 'animate-spin' : ''} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={cliModel}
                  onChange={(e) => setCliModel(e.target.value)}
                  placeholder="默认模型 (如 lu/qwen3)"
                  className="px-2 py-1 rounded bg-black/30 border border-white/10 text-xs font-mono"
                />
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={cliCwd}
                    onChange={(e) => setCliCwd(e.target.value)}
                    placeholder="项目目录 (可选)"
                    className="flex-1 min-w-0 px-2 py-1 rounded bg-black/30 border border-white/10 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await backendCall<string | null>('pick_folder').catch(() => null)
                      if (picked) setCliCwd(picked)
                    }}
                    className="px-2 py-1 rounded bg-white/5 border border-white/10 text-gray-400 hover:text-white"
                    title="选择项目文件夹"
                  >
                    <FolderOpen size={11} />
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(detectedClis.length > 0 ? detectedClis : [
                  { id: 'claude', label: 'Claude Code', protocol: 'Anthropic (/v1/messages)', installed: false },
                  { id: 'codex', label: 'OpenAI Codex CLI', protocol: 'OpenAI (/v1/responses)', installed: false },
                  { id: 'opencode', label: 'OpenCode', protocol: 'OpenAI (/v1/chat/completions)', installed: false },
                ]).map((cli) => (
                  <button
                    key={cli.id}
                    type="button"
                    disabled={!cli.installed || !laeuft}
                    onClick={async () => {
                      setCliMsg(null)
                      try {
                        const res = await backendCall<string>('launch_coding_cli', {
                          toolId: cli.id,
                          openaiBaseUrl: base,
                          apiKey: token,
                          model: cliModel,
                          cwd: cliCwd || null,
                        })
                        setCliMsg(res)
                      } catch (err) {
                        setCliMsg(err instanceof Error ? err.message : String(err))
                      }
                    }}
                    title={cli.installed ? `启动 ${cli.label} (${cli.protocol})` : `本机未检测到 ${cli.label}`}
                    className={`px-2.5 py-1 rounded t-micro border transition-colors ${
                      cli.installed && laeuft
                        ? 'bg-blue-600/15 border-blue-500/35 text-blue-700 dark:text-blue-300 hover:bg-blue-600/25'
                        : 'bg-white/5 border-white/10 text-gray-500 opacity-50 cursor-not-allowed'
                    }`}
                  >
                    启动 {cli.label}{cli.installed ? '' : ' (未安装)'}
                  </button>
                ))}
              </div>
              {!laeuft && (
                <div className="t-micro text-gray-500">请先点击上方 Start 启动本地 API 后再一键拉起终端。</div>
              )}
              {cliMsg && <div className="t-micro text-gray-400">{cliMsg}</div>}
            </div>
          )}
        </div>
      )}

      {/* GH Discussion #14 und C57: wer SillyTavern oder eine andere App
          anschliesst, soll hier lesen koennen, welches Feld welches ist. */}
      <div className="pt-1">
        <button
          onClick={() => setAnleitungOffen((v) => !v)}
          aria-expanded={anleitungOffen}
          data-testid="local-api-howto"
          className="flex items-center gap-1 t-micro text-gray-400 hover:text-gray-200"
        >
          {anleitungOffen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          Use with SillyTavern / other apps
        </button>
        {anleitungOffen && (
          <div className="mt-2 space-y-2">
            {clientAnleitung(base).map((a) => (
              <div key={a.titel}>
                <div className="t-micro text-gray-400">{a.titel}</div>
                <ol className="list-decimal pl-4 space-y-0.5">
                  {a.schritte.map((s) => (
                    <li key={s} className="t-micro text-gray-500 break-words">{s}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
