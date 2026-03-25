// File: components/HomeView.tsx
import {
  Button,
  Image,
  List,
  Navigation,
  NavigationStack,
  Script,
  Rectangle,
  RoundedRectangle,
  Section,
  Divider,
  Spacer,
  Text,
  HStack,
  VStack,
  ZStack,
  ScrollView,
  ProgressView,
  useColorScheme,
  useEffect,
  useRef,
  useState,
  Markdown,
} from "scripting";

import {
  loadConfig,
  type AppConfig,
  type HomeSectionKey,
} from "../utils/config";
import { SettingsView } from "./SettingsView";
import { loadMetaAsync, type MetaBundle } from "../utils/meta";
import {
  detectRimeDir,
  verifyInstallPathAccess,
  collectRimeCandidates,
} from "../utils/hamster";
import {
  getCheckCacheKey,
  loadSharedCheckCache,
  saveSharedCheckCache,
} from "../utils/check_cache";
import {
  checkAllUpdates,
  updateScheme,
  updateDict,
  autoUpdateAll,
  deployInputMethod,
  type AllUpdateResult,
} from "../utils/update_tasks";

const FULLSCREEN_SYMBOL =
  "arrow.up.left.and.down.right.and.arrow.up.right.and.down.left";

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

function readFraction(x: any): number | undefined {
  const toNum = (v: any) => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string") {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return undefined;
  };

  const direct = toNum(x);
  if (direct !== undefined) return direct;

  const p1 = toNum(x?.percent);
  if (p1 !== undefined) return p1;

  const p2 = toNum(x?.fractionCompleted);
  if (p2 !== undefined) return p2;

  const p3 = toNum(x?.progress?.fractionCompleted);
  if (p3 !== undefined) return p3;

  return undefined;
}

function pctFromFraction(f?: number) {
  const v = typeof f === "number" && Number.isFinite(f) ? clamp01(f) : 0;
  return `${(v * 100).toFixed(2)}%`;
}

function selectedSchemeFromConfig(cfg: AppConfig): string {
  return cfg.schemeEdition === "traditional" ? "繁体全量" : "简体全量";
}

function selectedSourceFromConfig(cfg: AppConfig): string {
  if (cfg.releaseSource === "zrmfans") {
    return cfg.schemeEdition === "traditional"
      ? "pfeiwu（繁体自动回退 GitHub）"
      : "pfeiwu";
  }
  return "GitHub Releases";
}

function normalizeMetaScheme(
  metaScheme: MetaBundle["scheme"],
  fallback: AppConfig,
): {
  selected: string;
  schemeEdition?: AppConfig["schemeEdition"];
} {
  if (!metaScheme) return { selected: selectedSchemeFromConfig(fallback) };
  const edition = metaScheme.schemeEdition;
  const selected =
    metaScheme.selectedScheme ??
    (edition === "simplified"
      ? "简体全量"
      : edition === "traditional"
        ? "繁体全量"
        : selectedSchemeFromConfig(fallback));
  return {
    selected,
    schemeEdition: edition,
  };
}

function GridButton(props: {
  title: string;
  icon: string;
  disabled?: boolean;
  color?: string;
  onPress: () => void;
}) {
  const colorScheme = useColorScheme();
  const haptic = () => {
    try {
      (globalThis as any).HapticFeedback?.mediumImpact?.();
    } catch {}
  };
  const tintColor: any = props.disabled
    ? "secondaryLabel"
    : (props.color ?? "systemBlue");
  const darkCardFill: any = props.disabled
    ? "rgba(58,58,60,0.72)"
    : "rgba(58,58,60,0.96)";
  return (
    <Button
      action={() => {
        haptic();
        props.onPress();
      }}
      disabled={props.disabled}
      buttonStyle="plain"
      tint={tintColor}
      frame={{ maxWidth: "infinity", minHeight: 62 }}
    >
      {colorScheme === "dark" ? (
        <ZStack
          frame={{ maxWidth: "infinity", minHeight: 62, maxHeight: "infinity" }}
          background={"rgba(0,0,0,0.001)"}
        >
          <RoundedRectangle
            cornerRadius={16}
            fill={darkCardFill}
            stroke={"separator"}
            frame={{
              maxWidth: "infinity",
              minHeight: 62,
              maxHeight: "infinity",
            }}
          />
          <VStack
            spacing={3}
            frame={{
              maxWidth: "infinity",
              minHeight: 62,
              maxHeight: "infinity",
            }}
            padding={{ top: 6, bottom: 6, leading: 6, trailing: 6 }}
          >
            <Spacer />
            <Image
              systemName={props.icon}
              font="title2"
              frame={{ height: 22 }}
              foregroundStyle={tintColor}
            />
            <Text
              font="footnote"
              frame={{
                maxWidth: "infinity",
                minHeight: 16,
                alignment: "center" as any,
              }}
              lineLimit={1}
              multilineTextAlignment="center"
              foregroundStyle={tintColor}
            >
              {props.title}
            </Text>
            <Spacer />
          </VStack>
        </ZStack>
      ) : (
        <VStack
          spacing={0}
          frame={{ maxWidth: "infinity", minHeight: 62, maxHeight: "infinity" }}
          background={{
            style: "secondarySystemBackground",
            shape: { type: "rect", cornerRadius: 16 },
          }}
        >
          <VStack
            spacing={3}
            frame={{
              maxWidth: "infinity",
              minHeight: 62,
              maxHeight: "infinity",
            }}
            padding={{ top: 6, bottom: 6, leading: 6, trailing: 6 }}
            background={"rgba(0,0,0,0.001)"}
          >
            <Spacer />
            <Image
              systemName={props.icon}
              font="title2"
              frame={{ height: 22 }}
              foregroundStyle={tintColor}
            />
            <Text
              font="footnote"
              frame={{
                maxWidth: "infinity",
                minHeight: 16,
                alignment: "center" as any,
              }}
              lineLimit={1}
              multilineTextAlignment="center"
              foregroundStyle={tintColor}
            >
              {props.title}
            </Text>
            <Spacer />
          </VStack>
        </VStack>
      )}
    </Button>
  );
}

function RowKV(props: { k: string; v: string }) {
  return (
    <HStack>
      <Text>{props.k}</Text>
      <Spacer />
      <Text>{props.v}</Text>
    </HStack>
  );
}

type AlertNode = any;
type AlertState = {
  title: string;
  isPresented: boolean;
  message: AlertNode;
  actions: AlertNode;
};

type LogLevel = "INFO" | "WARN" | "ERROR" | "SUCCESS";
type LogScope =
  | "SYSTEM"
  | "CHECK"
  | "SCHEME"
  | "DICT"
  | "AUTO"
  | "DEPLOY"
  | "PATH";

type LogEntry = {
  id: string;
  at: string;
  level: LogLevel;
  scope: LogScope;
  message: string;
};

type UpdateDecision = {
  scheme: boolean;
  dict: boolean;
};

type HomeSessionState = {
  remoteSchemeVer: string;
  remoteDictMark: string;
  notes: string;
  lastCheck: AllUpdateResult | null;
  lastCheckDecision: UpdateDecision | null;
  lastCheckKey: string;
  logs: LogEntry[];
};

const DEFAULT_HOME_SESSION_STATE: HomeSessionState = {
  remoteSchemeVer: "请检查更新",
  remoteDictMark: "请检查更新",
  notes: "请检查更新",
  lastCheck: null,
  lastCheckDecision: null,
  lastCheckKey: "",
  logs: [],
};

let homeSessionState: HomeSessionState = { ...DEFAULT_HOME_SESSION_STATE };
let launchAutoCheckHandled = false;

function nowTimeLabel(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function makeLogEntry(
  level: LogLevel,
  scope: LogScope,
  message: string,
): LogEntry {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: nowTimeLabel(),
    level,
    scope,
    message: String(message ?? "").trim(),
  };
}

function formatLogEntry(entry: LogEntry): string {
  return `${entry.at} [${entry.level}] [${entry.scope}] ${entry.message}`;
}

function replacePathPrefix(message: string, rootPath: string): string {
  const root = String(rootPath ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (!root) return message;
  const slash = root.lastIndexOf("/");
  const rootName = slash >= 0 ? root.slice(slash + 1) : root;
  if (!rootName) return message;
  const variants = new Set<string>([root]);
  if (root.startsWith("/private/")) variants.add(root.slice("/private".length));
  else if (root.startsWith("/")) variants.add(`/private${root}`);
  let out = message;
  for (const variant of variants) {
    out = out.split(variant).join(rootName);
  }
  return out;
}

function normalizeMark(value: string | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function buildUpdateDecision(
  localMeta: MetaBundle | undefined,
  remote: AllUpdateResult,
): UpdateDecision {
  const schemeRemoteMark = normalizeMark(
    remote.scheme?.tag ?? remote.scheme?.name,
  );
  const dictRemoteMark = normalizeMark(remote.dict?.remoteIdOrSha);
  return {
    scheme: !!(
      schemeRemoteMark &&
      normalizeMark(localMeta?.scheme?.remoteTagOrName) !== schemeRemoteMark
    ),
    dict: !!(
      dictRemoteMark &&
      normalizeMark(localMeta?.dict?.remoteIdOrSha) !== dictRemoteMark
    ),
  };
}

function decorateLogMessage(message: string): string {
  const text = String(message ?? "").trim();
  if (!text) return text;
  if (/^(🟢|🌐|⬇️|🗑️|📝|⏭️|🚀|⏱️|❌|✅|🔎|ℹ️)\s/u.test(text)) return text;
  if (text.includes("可更新") || text.includes("有可用更新"))
    return `🟢 ${text}`;
  if (text.includes("远程")) return `🌐 ${text}`;
  if (
    text.includes("下载地址") ||
    text.includes("下载中") ||
    text.includes("资产")
  )
    return `⬇️ ${text}`;
  if (text.includes("删除") || text.includes("清理")) return `🗑️ ${text}`;
  if (text.includes("写入") || text.includes("整理")) return `📝 ${text}`;
  if (text.includes("跳过排除文件")) return `⏭️ ${text}`;
  if (text.includes("部署")) return `🚀 ${text}`;
  if (text.includes("超时")) return `⏱️ ${text}`;
  if (text.includes("失败") || text.includes("错误")) return `❌ ${text}`;
  if (text.includes("完成")) return `✅ ${text}`;
  if (text.includes("检查")) return `🔎 ${text}`;
  return `ℹ️ ${text}`;
}

function logLevelColor(level: LogLevel) {
  if (level === "SUCCESS") return "systemGreen";
  if (level === "WARN") return "systemOrange";
  if (level === "ERROR") return "systemRed";
  return "systemBlue";
}

function logScopeColor(scope: LogScope) {
  if (scope === "CHECK") return "systemBlue";
  if (scope === "AUTO") return "systemPurple";
  if (scope === "SCHEME") return "systemGreen";
  if (scope === "DICT") return "systemOrange";
  if (scope === "DEPLOY") return "systemPink";
  if (scope === "PATH") return "systemOrange";
  return "secondaryLabel";
}

function LogEntryRow(props: { entry: LogEntry; insetLeft?: number }) {
  const insetLeft = Math.max(0, Number(props.insetLeft ?? 0));
  const highlightUpdate = props.entry.message.endsWith("可更新");
  const updatePrefix = highlightUpdate
    ? props.entry.message.slice(0, -3).trimEnd()
    : props.entry.message;
  return (
    <HStack
      key={props.entry.id}
      spacing={0}
      frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
    >
      {insetLeft > 0 ? (
        <Rectangle
          foregroundStyle="clear"
          frame={{ width: insetLeft, height: 1 }}
        />
      ) : null}
      <VStack
        spacing={2}
        padding={{ top: 1, bottom: 2 }}
        frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
      >
        <HStack
          spacing={8}
          frame={{ maxWidth: "infinity", alignment: "leading" as any }}
        >
          <Text
            font="footnote"
            foregroundStyle="secondaryLabel"
            frame={{ alignment: "leading" as any }}
          >
            {props.entry.at}
          </Text>
          <Text
            font="footnote"
            foregroundStyle={logLevelColor(props.entry.level)}
            frame={{ alignment: "leading" as any }}
          >
            [{props.entry.level}]
          </Text>
          <Text
            font="footnote"
            foregroundStyle={logScopeColor(props.entry.scope)}
            frame={{ alignment: "leading" as any }}
          >
            [{props.entry.scope}]
          </Text>
          <Spacer />
        </HStack>
        {highlightUpdate ? (
          <HStack
            spacing={4}
            frame={{ maxWidth: "infinity", alignment: "leading" as any }}
          >
            <Text
              font="body"
              frame={{ alignment: "leading" as any }}
              multilineTextAlignment="leading"
              selectionDisabled={false}
            >
              {updatePrefix}
            </Text>
            <Text
              font="body"
              foregroundStyle="systemGreen"
              frame={{ alignment: "leading" as any }}
            >
              可更新
            </Text>
            <Spacer />
          </HStack>
        ) : (
          <Text
            font="body"
            frame={{ maxWidth: "infinity", alignment: "leading" as any }}
            multilineTextAlignment="leading"
            selectionDisabled={false}
          >
            {props.entry.message}
          </Text>
        )}
      </VStack>
    </HStack>
  );
}

function FullscreenLogView(props: { logs: LogEntry[] }) {
  const dismiss = Navigation.useDismiss();
  const [visibleLogs, setVisibleLogs] = useState<LogEntry[] | null>(null);
  const copyAllLogs = () => {
    try {
      (globalThis as any).Clipboard?.copyText?.(
        props.logs.map(formatLogEntry).join("\n"),
      );
      (globalThis as any).HapticFeedback?.mediumImpact?.();
    } catch {}
  };

  useEffect(() => {
    setVisibleLogs(null);
    const timer = setTimeout(() => {
      setVisibleLogs(props.logs);
    }, 80);
    return () => clearTimeout(timer);
  }, [props.logs]);

  return (
    <NavigationStack>
      <VStack
        navigationTitle={"详细日志"}
        navigationBarTitleDisplayMode={"inline"}
        toolbar={{
          topBarLeading: (
            <Button
              title=""
              systemImage="xmark"
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                dismiss();
              }}
            />
          ),
          topBarTrailing: (
            <Button title="" systemImage="doc.on.doc" action={copyAllLogs} />
          ),
        }}
      >
        <ScrollView
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          padding={{ top: 8, bottom: 8, leading: 18, trailing: 14 }}
        >
          <VStack
            spacing={2}
            frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
          >
            {visibleLogs == null ? (
              <VStack
                spacing={10}
                frame={{
                  maxWidth: "infinity",
                  maxHeight: "infinity",
                  alignment: "center" as any,
                }}
                padding={{ top: 20, bottom: 20 }}
              >
                <ProgressView />
                <Text font="footnote" foregroundStyle="secondaryLabel">
                  加载日志中...
                </Text>
              </VStack>
            ) : visibleLogs.length ? (
              visibleLogs.map((entry) => (
                <LogEntryRow key={entry.id} entry={entry} insetLeft={18} />
              ))
            ) : (
              <HStack
                spacing={0}
                frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
              >
                <Rectangle
                  foregroundStyle="clear"
                  frame={{ width: 18, height: 1 }}
                />
                <Text
                  font="footnote"
                  foregroundStyle="secondaryLabel"
                  frame={{ maxWidth: "infinity", alignment: "leading" as any }}
                  multilineTextAlignment="leading"
                  selectionDisabled={false}
                >
                  暂无详细日志
                </Text>
              </HStack>
            )}
          </VStack>
        </ScrollView>
      </VStack>
    </NavigationStack>
  );
}

function FullscreenNotesView(props: { content: string }) {
  const dismiss = Navigation.useDismiss();
  const [visibleContent, setVisibleContent] = useState<string | null>(null);

  useEffect(() => {
    setVisibleContent(null);
    const timer = setTimeout(() => {
      setVisibleContent(props.content);
    }, 80);
    return () => clearTimeout(timer);
  }, [props.content]);

  return (
    <NavigationStack>
      <VStack
        navigationTitle={"更新说明"}
        navigationBarTitleDisplayMode={"inline"}
        toolbar={{
          topBarLeading: (
            <Button
              title=""
              systemImage="xmark"
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                dismiss();
              }}
            />
          ),
        }}
      >
        <ScrollView
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          padding
        >
          {visibleContent == null ? (
            <VStack
              spacing={10}
              frame={{
                maxWidth: "infinity",
                maxHeight: "infinity",
                alignment: "center" as any,
              }}
              padding={{ top: 20, bottom: 20 }}
            >
              <ProgressView />
              <Text font="footnote" foregroundStyle="secondaryLabel">
                加载更新说明中...
              </Text>
            </VStack>
          ) : (
            <Markdown content={visibleContent} />
          )}
        </ScrollView>
      </VStack>
    </NavigationStack>
  );
}

function progressStageLabel(stage: string): string {
  const text = String(stage ?? "");
  if (text.includes("下载中")) return "下载中";
  if (text.includes("清理旧文件")) return "删除中";
  if (
    text.includes("解压") ||
    text.includes("整理") ||
    text.includes("写入") ||
    text.includes("校验")
  )
    return "写入中";
  return "处理中";
}

export function HomeView() {
  const [cfg, setCfg] = useState<AppConfig>(() => loadConfig());

  // 本地信息
  const [localSelectedScheme, setLocalSelectedScheme] = useState("暂无法获取");
  const [localSchemeVersion, setLocalSchemeVersion] = useState("暂无法获取");
  const [localDictMark, setLocalDictMark] = useState("暂无法获取");

  // 远程信息
  const [remoteSchemeVer, setRemoteSchemeVer] = useState(
    () => homeSessionState.remoteSchemeVer,
  );
  const [remoteDictMark, setRemoteDictMark] = useState(
    () => homeSessionState.remoteDictMark,
  );
  const [notes, setNotes] = useState(() => homeSessionState.notes);
  const [lastCheck, setLastCheck] = useState<AllUpdateResult | null>(
    () => homeSessionState.lastCheck,
  );
  const [lastCheckDecision, setLastCheckDecision] =
    useState<UpdateDecision | null>(() => homeSessionState.lastCheckDecision);
  const [lastCheckKey, setLastCheckKey] = useState(
    () => homeSessionState.lastCheckKey,
  );
  const [logs, setLogs] = useState<LogEntry[]>(() => homeSessionState.logs);

  // 状态
  const [stage, setStage] = useState("就绪");
  const [progressPct, setProgressPct] = useState("0.00%");
  const [progressValue, setProgressValue] = useState<number | undefined>(
    undefined,
  );
  const [busy, setBusy] = useState(false);
  const [pathUsable, setPathUsable] = useState(false);
  const [alert, setAlert] = useState<AlertState>({
    title: "",
    isPresented: false,
    message: <Text> </Text>,
    actions: <Text> </Text>,
  });

  // ✅ 只在“真正下载”时显示进度
  const [showProgress, setShowProgress] = useState(false);

  function resetRemote() {
    setRemoteSchemeVer(DEFAULT_HOME_SESSION_STATE.remoteSchemeVer);
    setRemoteDictMark(DEFAULT_HOME_SESSION_STATE.remoteDictMark);
    setNotes(DEFAULT_HOME_SESSION_STATE.notes);
    setLastCheck(DEFAULT_HOME_SESSION_STATE.lastCheck);
    setLastCheckDecision(DEFAULT_HOME_SESSION_STATE.lastCheckDecision);
    setLastCheckKey(DEFAULT_HOME_SESSION_STATE.lastCheckKey);
  }

  function checkKey(c: AppConfig) {
    return getCheckCacheKey(c);
  }

  function closeAlert() {
    setAlert((a) => ({ ...a, isPresented: false }));
  }

  function pushLog(
    level: LogLevel,
    scope: LogScope,
    message: string,
    targetCfg?: AppConfig,
  ) {
    const currentCfg = targetCfg ?? cfg;
    if (!currentCfg.showVerboseLog) return;
    let normalizedMessage = String(message ?? "").trim();
    normalizedMessage = replacePathPrefix(
      normalizedMessage,
      currentCfg.hamsterRootPath,
    );
    normalizedMessage = decorateLogMessage(normalizedMessage);
    const entry = makeLogEntry(level, scope, normalizedMessage);
    setLogs((prev) => {
      const next = prev.concat(entry);
      const trimmed = next.length > 200 ? next.slice(next.length - 200) : next;
      homeSessionState = {
        ...homeSessionState,
        logs: trimmed,
      };
      return trimmed;
    });
  }

  function setStageAndMaybeLog(
    message: string,
    scope: LogScope = "SYSTEM",
    level: LogLevel = "INFO",
    logIt = false,
  ) {
    setStage(message);
    if (logIt) pushLog(level, scope, message);
  }

  function wrapStageReporter(scope: LogScope) {
    return (message: string) => {
      setStageAndMaybeLog(message, scope, "INFO", true);
    };
  }

  function wrapDetailLogger(scope: LogScope, level: LogLevel = "INFO") {
    return (message: string) => {
      pushLog(level, scope, message);
    };
  }

  function pushCheckResultLog(
    label: string,
    remoteMark: string,
    needUpdate: boolean,
  ) {
    pushLog(
      needUpdate ? "SUCCESS" : "INFO",
      "CHECK",
      `远程${label}：${remoteMark}${needUpdate ? "  可更新" : ""}`,
    );
  }

  async function guardPathAccess(showPopup: boolean): Promise<boolean> {
    const current = loadConfig();
    const r = await verifyInstallPathAccess(current);
    if (r.ok) {
      setPathUsable(true);
      return true;
    }
    setPathUsable(false);
    setStageAndMaybeLog(
      "路径不可用，请在设置中添加或重新添加书签文件夹。",
      "PATH",
      "WARN",
      true,
    );
    if (showPopup) {
      const msg = r.reason
        ? `${r.reason}\n请在设置中添加或重新添加书签文件夹。`
        : "请在设置中添加或重新添加书签文件夹。";
      setAlert({
        title: "路径不可用",
        isPresented: true,
        message: <Text>{msg}</Text>,
        actions: (
          <HStack>
            <Button
              title="取消"
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                closeAlert();
              }}
            />
            <Button
              title="确认"
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                closeAlert();
                Script.exit();
              }}
            />
          </HStack>
        ),
      });
    }
    return false;
  }

  async function findLocalMeta(
    current: AppConfig,
  ): Promise<{ meta?: MetaBundle; candidates: string[] }> {
    const normPath = (s: string) =>
      String(s ?? "")
        .trim()
        .replace(/\/+$/, "");
    const pushCandidate = (arr: string[], p?: string) => {
      const x = normPath(String(p ?? ""));
      if (x) arr.push(x);
    };

    let installRoot = "";
    try {
      const { rimeDir } = await detectRimeDir(current);
      if (rimeDir) installRoot = rimeDir;
    } catch {}
    if (!installRoot) {
      installRoot = current.hamsterRootPath;
    }

    const candidates: string[] = [];
    pushCandidate(candidates, installRoot);
    if (
      current.hamsterRootPath &&
      normPath(current.hamsterRootPath) !== normPath(installRoot)
    ) {
      pushCandidate(candidates, current.hamsterRootPath);
    }
    if (current.hamsterRootPath) {
      const rimeCandidates = await collectRimeCandidates(
        current.hamsterRootPath,
      );
      for (const c of rimeCandidates) pushCandidate(candidates, c);
    }

    try {
      const fm: any = (globalThis as any).FileManager;
      if (
        fm?.bookmarkedPath &&
        (current.hamsterBookmarkName || current.hamsterRootPath)
      ) {
        if (current.hamsterBookmarkName) {
          const p = fm.bookmarkedPath(current.hamsterBookmarkName);
          const resolved = p && typeof p.then === "function" ? await p : p;
          if (resolved) pushCandidate(candidates, String(resolved));
        }
      }
      if (fm?.getAllFileBookmarks) {
        const r = fm.getAllFileBookmarks();
        const list = r && typeof r.then === "function" ? await r : r;
        const arr = Array.isArray(list) ? list : [];
        if (current.hamsterBookmarkName) {
          const byName = arr.find(
            (b: any) => String(b?.name ?? "") === current.hamsterBookmarkName,
          );
          if (byName?.path) pushCandidate(candidates, String(byName.path));
        }
      }
    } catch {}

    const uniq = Array.from(new Set(candidates.map(normPath).filter(Boolean)));
    for (const root of uniq) {
      const m = await loadMetaAsync(root, current.hamsterBookmarkName);
      if (m.scheme || m.dict) {
        return { meta: m, candidates: uniq };
      }
    }
    if (current.hamsterBookmarkName) {
      try {
        const byBookmark = await loadMetaAsync("", current.hamsterBookmarkName);
        if (byBookmark.scheme || byBookmark.dict) {
          return { meta: byBookmark, candidates: uniq };
        }
      } catch {}
    }
    return { meta: undefined, candidates: uniq };
  }

  async function refreshLocal(current: AppConfig): Promise<boolean> {
    const selected = selectedSchemeFromConfig(current);
    setLocalSelectedScheme(selected);

    const { meta, candidates } = await findLocalMeta(current);
    if (!candidates.length || !meta) {
      setLocalSchemeVersion("暂无法获取");
      setLocalDictMark("暂无法获取");
      return false;
    }

    const localScheme = normalizeMetaScheme(meta.scheme, current);
    setLocalSelectedScheme(localScheme.selected);

    setLocalSchemeVersion(meta.scheme?.remoteTagOrName ?? "暂无法获取");
    setLocalDictMark(meta.dict?.remoteIdOrSha ?? "暂无法获取");
    return true;
  }

  async function refreshLastCheckDecision(
    current: AppConfig,
    remoteOverride?: AllUpdateResult | null,
  ) {
    const remote =
      remoteOverride ?? (lastCheckKey === checkKey(current) ? lastCheck : null);
    if (!remote) return;
    const { meta } = await findLocalMeta(current);
    const nextDecision = buildUpdateDecision(meta, remote);
    setLastCheck(remote);
    setLastCheckDecision(nextDecision);
    setLastCheckKey(checkKey(current));
    saveSharedCheckCache(current, remote, nextDecision);
  }

  function applySharedCheckCache(current: AppConfig) {
    const cache = loadSharedCheckCache();
    const ck = checkKey(current);
    if (cache && cache.key === ck && cache.data) {
      setLastCheck(cache.data);
      setLastCheckDecision(cache.decision ?? null);
      setLastCheckKey(ck);
      setRemoteSchemeVer(
        cache.data.scheme?.tag ?? cache.data.scheme?.name ?? "未知版本",
      );
      setRemoteDictMark(cache.data.dict?.name ?? "未知版本");
      setNotes(cache.data.scheme?.body ?? "");
    } else {
      resetRemote();
    }
  }

  async function performCheck(current: AppConfig, force = false) {
    if (busy) return;
    setBusy(true);
    setStageAndMaybeLog("正在检查更新...", "CHECK", "INFO", true);
    try {
      if (!force) {
        const cache = loadSharedCheckCache();
        const ck = checkKey(current);
        if (cache && cache.key === ck && cache.data) {
          pushLog("INFO", "CHECK", "使用本地检查记录");
          await refreshLastCheckDecision(current, cache.data);
          return;
        }
      }

      const r = await checkAllUpdates(current);
      setLastCheck(r);
      setRemoteSchemeVer(r.scheme?.tag ?? r.scheme?.name ?? "未知版本");
      setRemoteDictMark(r.dict?.name ?? "未知版本");
      setNotes(r.scheme?.body ?? "");

      const { meta } = await findLocalMeta(current);
      const decision = buildUpdateDecision(meta, r);
      setLastCheckDecision(decision);
      setLastCheckKey(checkKey(current));
      saveSharedCheckCache(current, r, decision);

      pushCheckResultLog(
        "全量包",
        r.scheme?.tag ?? r.scheme?.name ?? "未知",
        decision.scheme,
      );
      setStageAndMaybeLog(
        decision.scheme || decision.dict ? "发现可用更新" : "已是最新",
        "CHECK",
        "INFO",
        true,
      );
    } catch (e: any) {
      setStageAndMaybeLog(
        `检查失败：${e?.message ?? e}`,
        "CHECK",
        "ERROR",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function performUpdateScheme() {
    if (busy) return;
    setBusy(true);
    setShowProgress(true);
    setStageAndMaybeLog("准备更新全量包...", "SCHEME", "INFO", true);
    try {
      await updateScheme(cfg, {
        onStage: (s) => setStage(s),
        onLog: wrapDetailLogger("SCHEME"),
        onProgress: (p) => {
          const f = readFraction(p);
          setProgressValue(f);
          if (f !== undefined) setProgressPct(pctFromFraction(f));
        },
        autoDeploy: true,
      });
      await refreshLocal(cfg);
      pushLog("SUCCESS", "SCHEME", "全量包更新完成");
      setStageAndMaybeLog("全量包更新成功", "SCHEME", "SUCCESS");
      await performCheck(cfg, true);
    } catch (e: any) {
      setStageAndMaybeLog(
        `更新失败：${e?.message ?? e}`,
        "SCHEME",
        "ERROR",
        true,
      );
    } finally {
      setBusy(false);
      setShowProgress(false);
    }
  }

  async function performDeploy() {
    if (busy) return;
    setBusy(true);
    setStageAndMaybeLog("正在触发部署...", "DEPLOY", "INFO", true);
    try {
      await deployInputMethod(
        cfg,
        (s) => setStage(s),
        wrapDetailLogger("DEPLOY"),
      );
      setStageAndMaybeLog("部署指令已发送", "DEPLOY", "SUCCESS", true);
    } catch (e: any) {
      setStageAndMaybeLog(
        `部署失败：${e?.message ?? e}`,
        "DEPLOY",
        "ERROR",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function performAutoUpdate() {
    if (busy) return;
    setBusy(true);
    setShowProgress(true);
    setStageAndMaybeLog("正在执行全量更新...", "AUTO", "INFO", true);
    try {
      const res = await autoUpdateAll(
        cfg,
        {
          onStage: (s) => setStage(s),
          onLog: (s) => pushLog("INFO", "AUTO", s),
          onProgress: (p) => {
            const f = readFraction(p);
            setProgressValue(f);
            if (f !== undefined) setProgressPct(pctFromFraction(f));
          },
        },
        lastCheck || undefined,
        lastCheckDecision || undefined,
      );
      if (res.didUpdate) {
        await refreshLocal(cfg);
        await performCheck(cfg, true);
        setStageAndMaybeLog("自动全量执行完成", "AUTO", "SUCCESS", true);
      } else {
        setStageAndMaybeLog("无需执行自动更新", "AUTO", "INFO", true);
      }
    } catch (e: any) {
      setStageAndMaybeLog(
        `自动更新失败：${e?.message ?? e}`,
        "AUTO",
        "ERROR",
        true,
      );
    } finally {
      setBusy(false);
      setShowProgress(false);
    }
  }

  async function openSettings() {
    const haptic = () => {
      try {
        (globalThis as any).HapticFeedback?.mediumImpact?.();
      } catch {}
    };
    haptic();
    await Navigation.present({
      element: (
        <SettingsView
          initial={cfg}
          onDone={(next) => {
            setCfg(next);
            void (async () => {
              const usable = await guardPathAccess(false);
              if (usable) {
                await refreshLocal(next);
                applySharedCheckCache(next);
                await refreshLastCheckDecision(next);
              }
            })();
          }}
        />
      ),
    });
  }

  async function openFullscreenLogs() {
    await Navigation.present({
      element: <FullscreenLogView logs={logs} />,
    });
  }

  async function openFullscreenNotes() {
    await Navigation.present({
      element: <FullscreenNotesView content={notes} />,
    });
  }

  useEffect(() => {
    void (async () => {
      pushLog("INFO", "SYSTEM", "应用启动");
      const usable = await guardPathAccess(false);
      if (usable) {
        await refreshLocal(cfg);
        applySharedCheckCache(cfg);
        await refreshLastCheckDecision(cfg);
        if (cfg.autoCheckOnLaunch && !launchAutoCheckHandled) {
          launchAutoCheckHandled = true;
          void performCheck(cfg, false);
        }
      }
    })();
  }, []);

  const canAuto = lastCheckDecision?.scheme || lastCheckDecision?.dict;

  function renderSection(key: HomeSectionKey) {
    if (key === "local") {
      return (
        <Section key={key} header={<Text>本地信息</Text>}>
          <RowKV k="当前选择的方案" v={localSelectedScheme} />
          <RowKV k="下载源" v={selectedSourceFromConfig(cfg)} />
          <RowKV k="本地方案版本" v={localSchemeVersion} />
          <RowKV k="本地资源标记" v={localDictMark} />
        </Section>
      );
    }

    if (key === "remote") {
      return (
        <Section key={key} header={<Text>远程信息</Text>}>
          <RowKV k="远程方案版本" v={remoteSchemeVer} />
          <RowKV k="远程资源标记" v={remoteDictMark} />
        </Section>
      );
    }

    if (key === "notes") {
      return (
        <Section
          key={key}
          header={
            <HStack frame={{ maxWidth: "infinity", alignment: "center" as any }}>
              <Text>更新说明</Text>
              <Spacer />
              <Button
                buttonStyle="plain"
                action={() => {
                  try {
                    (globalThis as any).HapticFeedback?.mediumImpact?.();
                  } catch {}
                  void openFullscreenNotes();
                }}
              >
                <Image
                  systemName={FULLSCREEN_SYMBOL}
                  foregroundStyle="systemBlue"
                />
              </Button>
            </HStack>
          }
        >
          <ScrollView frame={{ height: 220 }} padding>
            <Markdown content={notes || "请检查更新"} />
          </ScrollView>
        </Section>
      );
    }

    if (key === "actions") {
      return (
        <Section key={key} header={<Text>操作</Text>}>
          <VStack spacing={6} padding={{ top: 1, bottom: 1 }}>
            <HStack spacing={10} alignment="center">
              <VStack frame={{ maxWidth: "infinity" }}>
                <GridButton
                  icon="arrow.down.circle"
                  title="方案"
                  color={lastCheckDecision?.scheme ? "systemGreen" : "systemBlue"}
                  onPress={performUpdateScheme}
                  disabled={busy || !pathUsable}
                />
              </VStack>
              <VStack frame={{ maxWidth: "infinity" }}>
                <GridButton
                  icon="paperplane"
                  title="部署"
                  onPress={performDeploy}
                  disabled={busy || !pathUsable}
                />
              </VStack>
              <VStack frame={{ maxWidth: "infinity" }}>
                <GridButton
                  icon="arrow.triangle.2.circlepath"
                  title="检查更新"
                  onPress={() => void performCheck(cfg, true)}
                  disabled={busy || !pathUsable}
                />
              </VStack>
            </HStack>
            <HStack spacing={10} alignment="center">
              <VStack frame={{ maxWidth: "infinity" }}>
                <GridButton
                  icon="bolt.fill"
                  title="自动更新"
                  color={canAuto ? "systemGreen" : "systemBlue"}
                  onPress={performAutoUpdate}
                  disabled={busy || !pathUsable}
                />
              </VStack>
              <VStack frame={{ maxWidth: "infinity" }}>
                <GridButton
                  icon="gearshape"
                  title="设置"
                  onPress={openSettings}
                  disabled={busy}
                />
              </VStack>
              <VStack frame={{ maxWidth: "infinity" }}>
                <GridButton
                  icon="doc.text.magnifyingglass"
                  title="日志"
                  onPress={openFullscreenLogs}
                  disabled={busy && !logs.length}
                />
              </VStack>
            </HStack>
          </VStack>
        </Section>
      );
    }

    return (
      <Section
        key={key}
        header={
          <HStack frame={{ maxWidth: "infinity", alignment: "center" as any }}>
            <Text>状态</Text>
            <Spacer />
            <Button
              buttonStyle="plain"
              disabled={busy && !logs.length}
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                void openFullscreenLogs();
              }}
            >
              <Image
                systemName={FULLSCREEN_SYMBOL}
                foregroundStyle={busy && !logs.length ? "secondaryLabel" : "systemBlue"}
              />
            </Button>
          </HStack>
        }
      >
        <VStack frame={{ maxWidth: "infinity", alignment: "topLeading" as any }} spacing={0}>
          <ScrollView frame={{ height: 160, maxWidth: "infinity" as any }} padding={{ top: 2, bottom: 2, leading: 0, trailing: 0 }}>
            <VStack spacing={2} frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}>
              {logs.length ? (
                logs.map((entry) => <LogEntryRow key={entry.id} entry={entry} />)
              ) : (
                <Text
                  font="footnote"
                  foregroundStyle="secondaryLabel"
                  frame={{ maxWidth: "infinity", alignment: "leading" as any }}
                  multilineTextAlignment="leading"
                >
                  暂无详细日志
                </Text>
              )}
            </VStack>
          </ScrollView>

          {busy && showProgress ? (
            <VStack spacing={8} padding={{ top: 8 }}>
              <Divider />
              <HStack alignment="center" spacing={8}>
                <Text frame={{ alignment: "leading" as any }}>
                  {progressStageLabel(stage)}
                </Text>
                {typeof progressValue === "number" ? (
                  <ProgressView
                    value={progressValue}
                    total={1}
                    progressViewStyle="linear"
                    frame={{ maxWidth: "infinity" }}
                  />
                ) : (
                  <ProgressView
                    progressViewStyle="linear"
                    frame={{ maxWidth: "infinity" }}
                  />
                )}
                <Text>{progressPct}</Text>
              </HStack>
            </VStack>
          ) : (
            <VStack spacing={8} padding={{ top: 8 }}>
              <Divider />
              <Text>{stage}</Text>
            </VStack>
          )}
        </VStack>
      </Section>
    );
  }

  return (
    <NavigationStack>
      <List
        navigationTitle={"魔然方案更新"}
        navigationBarTitleDisplayMode={"inline"}
        listStyle={"insetGroup"}
        toolbar={{
          topBarTrailing: (
            <Button title="" systemImage="gear" action={openSettings} />
          ),
        }}
      >
        {cfg.homeSectionOrder.map(renderSection)}
      </List>
    </NavigationStack>
  );
}
