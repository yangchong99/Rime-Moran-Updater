import {
  Button,
  HStack,
  Image,
  ScrollView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useState,
  Script,
} from "scripting"

import { loadConfig, type AppConfig } from "../utils/config"
import { loadMetaAsync, type MetaBundle } from "../utils/meta"
import { checkAllUpdates, type AllUpdateResult } from "../utils/update_tasks"
import { collectRimeCandidates, detectRimeDir, verifyInstallPathAccess } from "../utils/hamster"
import { saveSharedCheckCache, getCheckCacheKey } from "../utils/check_cache"

type UpdateDecision = {
  scheme: boolean
  dict: boolean
}

function normalizeMark(value?: string) {
  return String(value ?? "").trim().toLowerCase()
}

function buildUpdateDecision(localMeta: MetaBundle | undefined, remote: AllUpdateResult): UpdateDecision {
  const schemeRemoteMark = normalizeMark(remote.scheme?.tag ?? remote.scheme?.name)
  const dictRemoteMark = normalizeMark(remote.dict?.remoteIdOrSha)
  return {
    scheme: !!(schemeRemoteMark && normalizeMark(localMeta?.scheme?.remoteTagOrName) !== schemeRemoteMark),
    dict: !!(dictRemoteMark && normalizeMark(localMeta?.dict?.remoteIdOrSha) !== dictRemoteMark),
  }
}

function formatSchemeLabel(metaScheme: MetaBundle["scheme"], fallback: AppConfig) {
  if (!metaScheme) return fallback.schemeEdition === "traditional" ? "繁体全量" : "简体全量"
  if (metaScheme.selectedScheme) return metaScheme.selectedScheme
  return metaScheme.schemeEdition === "traditional" ? "繁体全量" : "简体全量"
}

function releaseSourceLabel(cfg: AppConfig) {
  if (cfg.releaseSource === "zrmfans") {
    return cfg.schemeEdition === "traditional" ? "pfeiwu（繁体回退 GitHub）" : "pfeiwu"
  }
  return "GitHub"
}

function inputMethodLabel(method: AppConfig["inputMethod"]) {
  return method === "hamster3" ? "元书输入法" : "仓输入法"
}

function countUpdates(decision: UpdateDecision | null) {
  if (!decision) return 0
  return [decision.scheme, decision.dict].filter(Boolean).length
}

async function findLocalMeta(current: AppConfig): Promise<MetaBundle | undefined> {
  const candidates: string[] = []
  const push = (p?: string) => {
    const x = String(p ?? "").trim().replace(/\/+$/, "")
    if (x) candidates.push(x)
  }
  try {
    const detected = await detectRimeDir(current)
    push(detected.rimeDir)
  } catch {}
  push(current.hamsterRootPath)
  const roots = Array.from(new Set(candidates))
  for (const root of roots) {
    const extra = await collectRimeCandidates(root)
    for (const item of extra) push(item)
  }
  const uniq = Array.from(new Set(candidates))
  for (const root of uniq) {
    try {
      const meta = await loadMetaAsync(root, current.hamsterBookmarkName)
      if (meta.scheme || meta.dict) return meta
    } catch {}
  }
  if (current.hamsterBookmarkName) {
    try {
      const meta = await loadMetaAsync("", current.hamsterBookmarkName)
      if (meta.scheme || meta.dict) return meta
    } catch {}
  }
  return undefined
}

function statusText(busy: boolean, status: string, decision: UpdateDecision | null, checked: boolean) {
  if (busy) return { text: "检查中…", color: "systemBlue" as any }
  if (status.includes("失败") || status.includes("不可用")) return { text: status, color: "systemRed" as any }
  if (!checked || !decision) return { text: status || "未检查", color: "secondaryLabel" as any }
  return countUpdates(decision) > 0
    ? { text: `有 ${countUpdates(decision)} 项可更新`, color: "systemGreen" as any }
    : { text: "已是最新", color: "systemGreen" as any }
}

export function KeyboardView() {
  const [cfg, setCfg] = useState<AppConfig>(() => loadConfig())
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("未检查")
  const [localScheme, setLocalScheme] = useState("暂无法获取")
  const [lastCheck, setLastCheck] = useState<AllUpdateResult | null>(null)
  const [lastDecision, setLastDecision] = useState<UpdateDecision | null>(null)
  const [lastCheckKey, setLastCheckKey] = useState("")

  async function refreshLocalInfo(current: AppConfig): Promise<MetaBundle | undefined> {
    const meta = await findLocalMeta(current)
    setLocalScheme(formatSchemeLabel(meta?.scheme, current))
    return meta
  }

  async function onCheckUpdate(mode: "auto" | "manual" = "manual") {
    setBusy(true)
    setStatus(mode === "auto" ? "正在自动检查更新…" : "正在检查更新…")
    try {
      const current = loadConfig()
      setCfg(current)
      await refreshLocalInfo(current)
      const access = await verifyInstallPathAccess(current)
      if (!access.ok) {
        setLastCheck(null)
        setLastDecision(null)
        setLastCheckKey("")
        setStatus("书签路径不可用，请去 App 中处理")
        return
      }

      const localMeta = await findLocalMeta(current)
      const remote = await checkAllUpdates(current)
      const decision = buildUpdateDecision(localMeta, remote)
      setLastCheck(remote)
      setLastDecision(decision)
      setLastCheckKey(getCheckCacheKey(current))
      saveSharedCheckCache(current, remote, decision as any)
      const updates = countUpdates(decision)
      setStatus(updates > 0 ? `已检查到 ${updates} 项可更新` : "已是最新")
    } catch (e: any) {
      setStatus(`检查失败：${String(e?.message ?? e)}`)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void (async () => {
      const current = loadConfig()
      setCfg(current)
      await refreshLocalInfo(current)
    })()
  }, [])

  const checked = lastCheckKey === getCheckCacheKey(cfg) && !!lastDecision
  const summary = statusText(busy, status, lastDecision, checked)
  const remoteVersion = lastCheck?.scheme?.tag ?? lastCheck?.scheme?.name ?? "未检查"

  return (
    <ScrollView>
      <VStack padding={14} spacing={12}>
        <VStack
          padding={14}
          spacing={10}
          background={{ style: "secondarySystemBackground", shape: { type: "rect", cornerRadius: 16 } }}
        >
          <HStack>
            <Text font="headline">魔然方案更新</Text>
            <Spacer />
            <Button buttonStyle="plain" action={() => Script.openApp?.()}>
              <Image systemName="arrow.up.forward.app" foregroundStyle="systemBlue" />
            </Button>
          </HStack>
          <Text font="subheadline" foregroundStyle={summary.color}>{summary.text}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">当前方案：{localScheme}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">远程版本：{remoteVersion}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">下载源：{releaseSourceLabel(cfg)}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">输入法：{inputMethodLabel(cfg.inputMethod)}</Text>
        </VStack>

        <Button
          title={busy ? "检查中…" : "检查更新"}
          systemImage="arrow.triangle.2.circlepath"
          action={() => void onCheckUpdate("manual")}
          disabled={busy}
        />
      </VStack>
    </ScrollView>
  )
}

  async function onOpenAppUpdate() {
    try {
      const url = Script.createRunSingleURLScheme("魔然方案更新", {
        action: "autoUpdate",
        requestId: String(Date.now()),
      })
      const openURLFn = (globalThis as any).openURL
      if (typeof openURLFn === "function") {
        await openURLFn(url)
        return
      }
      if (typeof Runtime.Safari?.openURL === "function") {
        await Runtime.Safari.openURL(url)
      }
    } catch {
      try {
        CustomKeyboard.dismissToHome()
      } catch { }
      return
    }
    await onNextKeyboard()
  }

  async function onNextKeyboard() {
    try {
      await (globalThis as any).CustomKeyboard?.nextKeyboard?.()
    } catch { }
  }

  useEffect(() => {
    const current = loadConfig()
    setCfg(current)
    void onCheckUpdate("auto")
  }, [])

  const checked = lastCheckKey === getCheckCacheKey(cfg) && !!lastDecision
  const headerState = overallStateText(busy, status, lastDecision, checked)
  const updateAvailable = checked && countUpdates(lastDecision) > 0
  const canOpenAppUpdate = !busy && updateAvailable

  return (
    <ScrollView frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <VStack spacing={10} padding={{ top: 12, bottom: 12, leading: 12, trailing: 12 }}>
        <VStack
          spacing={8}
          padding={{ top: 10, bottom: 10, leading: 10, trailing: 10 }}
          frame={{ maxWidth: "infinity" }}
        >
          <HStack>
            <Button
              action={() => { void onNextKeyboard() }}
              buttonStyle="plain"
            >
              <Text font="subheadline" lineLimit={1}>
                {localScheme}
              </Text>
            </Button>
            <Spacer />
            <Text font="caption" foregroundStyle={headerState.color}>
              {headerState.text}
            </Text>
          </HStack>

          <Text font="caption2" lineLimit={1} foregroundStyle="secondaryLabel">
            {releaseSourceLabel(cfg.releaseSource)} · {inputMethodLabel(cfg.inputMethod)}
          </Text>

          <VStack spacing={8}>
            <HStack spacing={8}>
              <StatusCard icon="doc.text" label="方案" state={remoteItemState("scheme")} />
              <StatusCard icon="books.vertical" label="词库" state={remoteItemState("dict")} />
              <StatusCard icon="shippingbox" label="模型" state={remoteItemState("model")} />
            </HStack>
          </VStack>

          <Rectangle foregroundStyle="separator" frame={{ maxWidth: "infinity", height: 1 }} />
        </VStack>

        <HStack spacing={8}>
          <CompactButton
            icon="arrow.clockwise"
            title="重新检查"
            disabled={busy}
            onPress={() => { void onCheckUpdate("manual") }}
          />
          <CompactButton
            icon="play.circle"
            title="去 App 更新"
            color={updateAvailable ? "systemGreen" : "systemBlue"}
            disabled={!canOpenAppUpdate}
            onPress={() => { void onOpenAppUpdate() }}
          />
        </HStack>
      </VStack>
    </ScrollView>
  )
}
