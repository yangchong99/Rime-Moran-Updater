// File: components/SettingsView.tsx
import {
  Button,
  Form,
  Navigation,
  NavigationStack,
  Section,
  Text,
  TextField,
  VStack,
  HStack,
  Toggle,
  Picker,
  useEffect,
  useMemo,
  useState,
} from "scripting";

import { Runtime } from "../utils/runtime";
import {
  loadConfig,
  saveConfig,
  DEFAULT_CONFIG,
  type AppConfig,
  type HomeSectionKey,
  type InputMethod,
  HOME_SECTION_LABELS,
} from "../utils/config";
import { callMaybeAsync, normalizePath, storage } from "../utils/common";
import { detectRimeDir, collectRimeCandidates } from "../utils/hamster";
import { clearMetaForRoot, loadMetaAsync } from "../utils/meta";
import { clearExtractedFilesForRoot } from "../utils/extracted_cache";
import { HomeSectionOrderView } from "./HomeSectionOrderView";

type AlertNode = any;
type AlertState = {
  title: string;
  isPresented: boolean;
  message: AlertNode;
  actions: AlertNode;
};

const INPUT_METHODS: { label: string; value: InputMethod }[] = [
  { label: "仓输入法", value: "hamster" },
  { label: "元书输入法", value: "hamster3" },
];

const RESET_STORAGE_KEYS = [
  "moran_updater_config",
  "moran_meta_store",
  "moran_extracted_files",
];

function normalizeSchemeFromMeta(
  meta: any,
): { schemeEdition: AppConfig["schemeEdition"] } | undefined {
  const edition = meta?.scheme?.schemeEdition;
  if (edition === "simplified" || edition === "traditional")
    return { schemeEdition: edition };
  if (edition === "base") return { schemeEdition: "simplified" };
  if (edition === "pro") return { schemeEdition: "traditional" };
  return undefined;
}

function normalizeInputMethodFromMeta(
  meta: any,
  detectedEngine: string,
): InputMethod | undefined {
  const input = String(
    meta?.scheme?.inputMethod ?? meta?.dict?.inputMethod ?? "",
  )
    .trim()
    .toLowerCase();
  if (input === "hamster" || input === "hamster3") return input;
  if (detectedEngine === "元书输入法") return "hamster3";
  if (detectedEngine === "仓输入法") return "hamster";
  return undefined;
}

async function collectMetaCandidatesAsync(
  base: AppConfig,
  detected?: string,
): Promise<string[]> {
  const out: string[] = [];
  const push = (p?: string) => {
    const x = normalizePath(String(p ?? ""));
    if (x) out.push(x);
  };
  push(detected);
  push(base.hamsterRootPath);
  const roots = Array.from(new Set(out.filter(Boolean)));
  for (const r of roots) {
    const candidates = await collectRimeCandidates(r);
    for (const c of candidates) push(c);
  }
  return Array.from(new Set(out));
}

export function SettingsView(props: {
  initial?: AppConfig;
  onDone?: (cfg: AppConfig) => void;
}) {
  const dismiss = Navigation.useDismiss();

  const initialCfg = props.initial ?? loadConfig();
  const initialSchemeEdition = initialCfg.schemeEdition;
  const initialHamsterRootPath = initialCfg.hamsterRootPath;
  const initialHamsterBookmarkName = initialCfg.hamsterBookmarkName;
  const [cfg, setCfg] = useState<AppConfig>(initialCfg);

  const [releaseIdx, setReleaseIdx] = useState<number>(
    initialCfg.releaseSource === "zrmfans" ? 1 : 0,
  );
  const [schemeIdx, setSchemeIdx] = useState<number>(
    initialCfg.schemeEdition === "traditional" ? 1 : 0,
  );
  const [inputIdx, setInputIdx] = useState<number>(() => {
    const i = INPUT_METHODS.findIndex(
      (m) => m.value === initialCfg.inputMethod,
    );
    return i >= 0 ? i : 0;
  });

  // 当 picker 变化时，同步回 cfg
  useEffect(() => {
    setCfg((c) => ({
      ...c,
      releaseSource: releaseIdx === 1 ? "zrmfans" : "github",
      schemeEdition: schemeIdx === 1 ? "traditional" : "simplified",
      inputMethod:
        INPUT_METHODS[Math.max(0, Math.min(INPUT_METHODS.length - 1, inputIdx))]
          .value,
    }));
  }, [releaseIdx, schemeIdx, inputIdx]);

  const [alert, setAlert] = useState<AlertState>({
    title: "",
    isPresented: false,
    message: <Text> </Text>,
    actions: <Text> </Text>,
  });
  const [bookmarks, setBookmarks] = useState<{ name: string; path: string }[]>(
    [],
  );
  const [bookmarkIdx, setBookmarkIdx] = useState<number>(0);

  useEffect(() => {
    const latest = props.initial ?? loadConfig();
    setCfg(latest);
    setReleaseIdx(latest.releaseSource === "zrmfans" ? 1 : 0);
    setSchemeIdx(latest.schemeEdition === "traditional" ? 1 : 0);
    const im = INPUT_METHODS.findIndex((m) => m.value === latest.inputMethod);
    setInputIdx(im >= 0 ? im : 0);
    (async () => {
      await refreshBookmarks(latest);
    })();
  }, []);

  function closeAlert() {
    setAlert((a) => ({ ...a, isPresented: false }));
  }

  function showInfo(title: string, msg: string) {
    setAlert({
      title,
      isPresented: true,
      message: <Text>{msg}</Text>,
      actions: (
        <Button
          title="OK"
          action={() => {
            try {
              (globalThis as any).HapticFeedback?.mediumImpact?.();
            } catch {}
            closeAlert();
          }}
        />
      ),
    });
  }

  async function openHomeSectionOrderSettings() {
    await Navigation.present({
      element: (
        <HomeSectionOrderView
          initialOrder={cfg.homeSectionOrder}
          onDone={(order: HomeSectionKey[]) => {
            setCfg((c) => ({ ...c, homeSectionOrder: order }));
          }}
        />
      ),
    });
  }

  async function syncSchemeFromLocal(base: AppConfig): Promise<AppConfig> {
    let detected = "";
    let detectedEngine = "";
    try {
      const r = await detectRimeDir(base);
      const { rimeDir } = r;
      detectedEngine = String(r?.engine ?? "");
      detected = rimeDir || "";
    } catch {
      detected = "";
      detectedEngine = "";
    }
    const candidates = await collectMetaCandidatesAsync(base, detected);
    if (!candidates.length && !base.hamsterBookmarkName) return base;

    let meta: any = undefined;
    for (const root of candidates) {
      try {
        const m = await loadMetaAsync(root, base.hamsterBookmarkName);
        if (m.scheme || m.dict) {
          meta = m;
          break;
        }
      } catch {}
    }
    if (!meta && base.hamsterBookmarkName) {
      try {
        const byBookmark = await loadMetaAsync("", base.hamsterBookmarkName);
        if (byBookmark.scheme || byBookmark.dict) {
          meta = byBookmark;
        }
      } catch {}
    }
    if (!meta) return base;
    const normalized = normalizeSchemeFromMeta(meta);
    const inputMethod = normalizeInputMethodFromMeta(meta, detectedEngine);

    const next: AppConfig = {
      ...base,
      inputMethod: inputMethod ?? base.inputMethod,
      schemeEdition: normalized?.schemeEdition ?? base.schemeEdition,
    };

    const changed =
      base.schemeEdition !== next.schemeEdition ||
      base.inputMethod !== next.inputMethod;
    if (!changed) return base;

    setSchemeIdx(next.schemeEdition === "traditional" ? 1 : 0);
    const inputMethodIdx = INPUT_METHODS.findIndex(
      (m) => m.value === next.inputMethod,
    );
    setInputIdx(inputMethodIdx >= 0 ? inputMethodIdx : 0);
    setCfg(next);
    return next;
  }

  async function refreshBookmarks(
    current?: AppConfig,
  ): Promise<{ name: string; path: string }[]> {
    const fm: any = (globalThis as any).FileManager ?? Runtime.FileManager;
    let list: any = [];
    if (fm?.getAllFileBookmarks) {
      try {
        const r = fm.getAllFileBookmarks();
        list = r && typeof r.then === "function" ? await r : r;
      } catch {
        list = [];
      }
    }
    const arr = Array.isArray(list) ? list : [];
    const cleaned = arr
      .map((x: any) => ({
        name: String(x?.name ?? ""),
        path: String(x?.path ?? ""),
      }))
      .filter((x: any) => x.name && x.path);
    setBookmarks(cleaned);

    const targetName = current?.hamsterBookmarkName ?? cfg.hamsterBookmarkName;
    const targetPath = current?.hamsterRootPath ?? cfg.hamsterRootPath;
    if (cleaned.length) {
      let idx = -1;
      if (targetName) idx = cleaned.findIndex((b) => b.name === targetName);
      if (idx < 0 && targetPath)
        idx = cleaned.findIndex((b) => b.path === targetPath);
      setBookmarkIdx(idx >= 0 ? idx : 0);
      if (idx >= 0) {
        const matched = cleaned[idx];
        const canUseByName = fm?.bookmarkExists
          ? !!(await callMaybeAsync(fm.bookmarkExists, fm, [matched.name]))
          : true;
        const resolved =
          fm?.bookmarkedPath && canUseByName
            ? String(
                (await callMaybeAsync(fm.bookmarkedPath, fm, [matched.name])) ??
                  "",
              )
            : matched.name
              ? ""
              : matched.path;
        const selectedPath = normalizePath(resolved || matched.path);
        const pathChanged =
          selectedPath !== normalizePath(targetPath) ||
          matched.name !== targetName;
        if (pathChanged) {
          try {
            let next = {
              ...loadConfig(),
              hamsterRootPath: selectedPath,
              hamsterBookmarkName: matched.name,
            };
            next = await syncSchemeFromLocal(next);
            setCfg(next);
          } catch {}
        }
      } else if (!targetPath) {
        const first = cleaned[0];
        const canUseByName = fm?.bookmarkExists
          ? !!(await callMaybeAsync(fm.bookmarkExists, fm, [first.name]))
          : true;
        const resolved =
          fm?.bookmarkedPath && canUseByName
            ? String(
                (await callMaybeAsync(fm.bookmarkedPath, fm, [first.name])) ??
                  first.path,
              )
            : first.path;
        setCfg((c) => ({
          ...c,
          hamsterRootPath: resolved,
          hamsterBookmarkName: first.name,
        }));
      }
    } else {
      setBookmarkIdx(0);
    }
    return cleaned;
  }

  async function saveAndClose() {
    let fixed: AppConfig = {
      ...cfg,
      inputMethod:
        INPUT_METHODS[Math.max(0, Math.min(INPUT_METHODS.length - 1, inputIdx))]
          .value,
    };

    try {
      const pathChanged =
        fixed.hamsterRootPath !== initialHamsterRootPath ||
        fixed.hamsterBookmarkName !== initialHamsterBookmarkName;
      if (pathChanged) {
        fixed = await syncSchemeFromLocal(fixed);
      }
      saveConfig(fixed);
      const schemeChanged = fixed.schemeEdition !== initialSchemeEdition;
      if (schemeChanged && !pathChanged) {
        try {
          const { rimeDir } = await detectRimeDir(fixed);
          const installRoot = rimeDir || fixed.hamsterRootPath;
          if (installRoot) {
            clearMetaForRoot(installRoot);
            clearExtractedFilesForRoot(installRoot);
          }
        } catch {}
      }
      props.onDone?.(fixed);
      dismiss();
    } catch (e: any) {
      showInfo("保存失败", String(e?.message ?? e));
    }
  }

  async function resetSettings() {
    try {
      const st = storage();
      for (const key of RESET_STORAGE_KEYS) {
        try {
          if (typeof st?.remove === "function") st.remove(key);
          else if (typeof st?.set === "function") st.set(key, "");
          else if (typeof st?.setString === "function") st.setString(key, "");
        } catch {}
      }

      const next: AppConfig = { ...DEFAULT_CONFIG };
      setCfg(next);
      setSchemeIdx(next.schemeEdition === "traditional" ? 1 : 0);
      setInputIdx(INPUT_METHODS.findIndex((m) => m.value === next.inputMethod));
      props.onDone?.(next);
      showInfo("已重置设置", "已清理本地设置、更新记录和解压缓存记录。");
    } catch (e: any) {
      showInfo("重置失败", String(e?.message ?? e));
    }
  }

  const schemeLabels = useMemo<string[]>(
    () => ["简体全量包", "繁体全量包"],
    [],
  );

  return (
    <NavigationStack>
      <VStack
        navigationTitle={"设置"}
        navigationBarTitleDisplayMode={"inline"}
        toolbar={{
          topBarTrailing: (
            <Button
              title="保存"
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                void saveAndClose();
              }}
            />
          ),
        }}
        alert={{
          title: alert.title,
          isPresented: alert.isPresented,
          onChanged: (v) => setAlert((a) => ({ ...a, isPresented: v })),
          message: alert.message,
          actions: alert.actions,
        }}
      >
        <Form formStyle="grouped">
          <Section header={<Text>Hamster 路径</Text>}>
            <TextField
              label={<Text>路径</Text>}
              value={cfg.hamsterRootPath}
              onChanged={(v: string) =>
                setCfg((c) => ({
                  ...c,
                  hamsterRootPath: v,
                  hamsterBookmarkName: "",
                }))
              }
              prompt="粘贴或选择 Hamster 根目录"
              textFieldStyle="roundedBorder"
            />
            <Text font="caption" foregroundStyle="secondaryLabel">
              请在 工具-文件书签 中添加相应文件夹，并在此选择该文件夹
            </Text>
            {bookmarks.length ? (
              <Picker
                title={"书签文件夹"}
                pickerStyle="menu"
                value={bookmarkIdx}
                onChanged={(idx: number) => {
                  try {
                    (globalThis as any).HapticFeedback?.heavyImpact?.();
                  } catch {}
                  setBookmarkIdx(idx);
                  const b = bookmarks[idx];
                  if (b?.path) {
                    (async () => {
                      const fm: any =
                        (globalThis as any).FileManager ?? Runtime.FileManager;
                      const canUseByName = fm?.bookmarkExists
                        ? !!(await callMaybeAsync(fm.bookmarkExists, fm, [
                            b.name,
                          ]))
                        : true;
                      const resolved =
                        fm?.bookmarkedPath && canUseByName
                          ? String(
                              (await callMaybeAsync(fm.bookmarkedPath, fm, [
                                b.name,
                              ])) ?? "",
                            )
                          : b.name
                            ? ""
                            : b.path;
                      const selectedPath = normalizePath(resolved || b.path);
                      let next: AppConfig = {
                        ...cfg,
                        hamsterRootPath: selectedPath,
                        hamsterBookmarkName: b.name,
                      };
                      try {
                        next = await syncSchemeFromLocal(next);
                        setCfg(next);
                      } catch {}
                    })();
                  }
                }}
              >
                {bookmarks.map((b, index) => (
                  <Text key={b.name} tag={index}>
                    {b.name}
                  </Text>
                ))}
              </Picker>
            ) : null}
          </Section>

          <Section header={<Text>下载源</Text>}>
            <Picker
              title={"下载源"}
              pickerStyle="menu"
              value={releaseIdx}
              onChanged={(v: number) => {
                try {
                  (globalThis as any).HapticFeedback?.heavyImpact?.();
                } catch {}
                setReleaseIdx(v);
              }}
            >
              <Text tag={0}>GitHub Releases</Text>
              <Text tag={1}>pfeiwu（仅简体包）</Text>
            </Picker>
            <Text font="caption" foregroundStyle="secondaryLabel">
              pfeiwu 当前仅提供 Simp-FullPack.zip，选择繁体时会自动回退到 GitHub。
            </Text>
          </Section>

          <Section header={<Text>GitHub 设置</Text>}>
            <TextField
              label={<Text>GitHub Token</Text>}
              value={cfg.githubToken}
              onChanged={(v: string) =>
                setCfg((c) => ({ ...c, githubToken: v }))
              }
              prompt="GitHub Token（可选）：提高请求限额"
              textFieldStyle="roundedBorder"
            />
          </Section>

          <Section header={<Text>方案选项</Text>}>
            <Picker
              title={"资源类型"}
              pickerStyle="menu"
              value={schemeIdx}
              onChanged={(v: number) => {
                try {
                  (globalThis as any).HapticFeedback?.heavyImpact?.();
                } catch {}
                setSchemeIdx(v);
              }}
            >
              {schemeLabels.map((label, index) => (
                <Text key={label} tag={index}>
                  {label}
                </Text>
              ))}
            </Picker>
          </Section>

          <Section header={<Text>输入法</Text>}>
            <Picker
              title={"输入法"}
              pickerStyle="menu"
              value={inputIdx}
              onChanged={(v: number) => {
                try {
                  (globalThis as any).HapticFeedback?.heavyImpact?.();
                } catch {}
                setInputIdx(v);
              }}
            >
              {INPUT_METHODS.map((m, index) => (
                <Text key={m.value} tag={index}>
                  {m.label}
                </Text>
              ))}
            </Picker>
          </Section>

          <Section header={<Text>更新设置</Text>}>
            <Toggle
              title={"启动时自动检查更新"}
              value={cfg.autoCheckOnLaunch}
              onChanged={(v: boolean) => {
                try {
                  (globalThis as any).HapticFeedback?.heavyImpact?.();
                } catch {}
                setCfg((c) => ({ ...c, autoCheckOnLaunch: v }));
              }}
              toggleStyle="switch"
            />
            <Toggle
              title={"更新时显示详细日志"}
              value={cfg.showVerboseLog}
              onChanged={(v: boolean) => {
                try {
                  (globalThis as any).HapticFeedback?.heavyImpact?.();
                } catch {}
                setCfg((c) => ({ ...c, showVerboseLog: v }));
              }}
              toggleStyle="switch"
            />
          </Section>

          <Section header={<Text>页面显示设置</Text>}>
            <Button
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                void openHomeSectionOrderSettings();
              }}
            >
              <HStack
                frame={{ width: "100%" as any }}
                padding={{ top: 10, bottom: 10 }}
              >
                <VStack spacing={4} frame={{ maxWidth: "infinity" }}>
                  <Text>主页区块排序</Text>
                  <Text font="caption" foregroundStyle="secondaryLabel">
                    {cfg.homeSectionOrder
                      .map((key) => HOME_SECTION_LABELS[key])
                      .join(" / ")}
                  </Text>
                </VStack>
              </HStack>
            </Button>
          </Section>

          <Section header={<Text>排除文件（按行）</Text>}>
            <TextField
              label={<Text>规则</Text>}
              value={cfg.excludePatternsText}
              onChanged={(v: string) =>
                setCfg((c) => ({ ...c, excludePatternsText: v }))
              }
              axis="vertical"
              lineLimit={{ min: 6, max: 10 }}
              prompt={"例如：\nuser.yaml\n*.custom.yaml\ntips_show.txt"}
              textFieldStyle="roundedBorder"
            />
          </Section>

          <Section
            footer={
              <Text font="caption" foregroundStyle="secondaryLabel">
                将清理本地设置、更新记录和解压缓存记录。重置后需要重新选择路径并按需重新配置。
              </Text>
            }
          >
            <Button
              role="destructive"
              action={() => {
                try {
                  (globalThis as any).HapticFeedback?.mediumImpact?.();
                } catch {}
                void resetSettings();
              }}
            >
              <HStack
                frame={{ width: "100%" as any }}
                padding={{ top: 10, bottom: 6 }}
              >
                <Text
                  font="headline"
                  foregroundStyle="systemRed"
                  frame={{ maxWidth: "infinity", alignment: "center" as any }}
                >
                  重置设置
                </Text>
              </HStack>
            </Button>
          </Section>
        </Form>
      </VStack>
    </NavigationStack>
  );
}
