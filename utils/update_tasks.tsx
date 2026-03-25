// File: utils/update_tasks.ts
import { Path } from "scripting";
import type { AppConfig } from "./config";
import { getExcludePatterns } from "./config";
import { Runtime } from "./runtime";
import {
  sleep,
  FM,
  removePathLoose,
  tempDownloadPath,
  pickGithubSha256FromDigest,
  globToRegExp,
  pickExpectedSize,
  getFileSize,
} from "./common";
import { downloadWithProgress } from "./downloader";
import { ensureDir, removeDirSafe, unzipToDirWithOverwrite } from "./fs";
import { deployHamster } from "./deploy";
import { assertInstallPathAccess, detectRimeDir } from "./hamster";

import { loadMetaAsync, setDictMeta, setSchemeMeta } from "./meta";
import { removeExtractedFiles, setExtractedFiles } from "./extracted_cache";

const OWNER = "rimeinn";
const GH_REPO = "rime-moran";

const HTTP_TIMEOUT_MS = 30 * 1000;

export type RemoteAsset = {
  name: string;
  url: string;
  tag?: string;
  body?: string;
  updatedAt?: string;
  remoteIdOrSha?: string;
  size?: number;
};

export type AllUpdateResult = {
  scheme?: RemoteAsset;
  dict?: RemoteAsset;
  model?: RemoteAsset;
};

export type AutoUpdateRunResult = {
  remote: AllUpdateResult;
  updated: {
    scheme: boolean;
    dict: boolean;
    model: boolean;
  };
  didUpdate: boolean;
  didDeploy: boolean;
};

export type UpdateDecision = {
  scheme: boolean;
  dict: boolean;
  model: boolean;
};

function normalizeMark(v?: string): string {
  return String(v ?? "")
    .trim()
    .toLowerCase();
}

function ensureRemoteMark(
  asset?: RemoteAsset,
  kind?: "dict" | "model",
): string | undefined {
  if (!asset) return undefined;
  const direct = String(asset.remoteIdOrSha ?? "").trim();
  if (direct) return direct;

  const name = String(asset.name ?? "").trim();
  const size =
    typeof asset.size === "number" &&
    Number.isFinite(asset.size) &&
    asset.size > 0
      ? asset.size
      : undefined;
  if (kind && name && size) return `${kind}:${name}:${size}`;

  const updatedAt = String(asset.updatedAt ?? "").trim();
  if (kind && name && updatedAt) return `${kind}:${name}:${updatedAt}`;

  const tag = String(asset.tag ?? "").trim();
  if (kind && name && tag) return `${kind}:${name}:${tag}`;

  const url = String(asset.url ?? "").trim();
  if (kind && name && url) return `${kind}:${name}:${url}`;

  return undefined;
}

function emitProgress(
  onProgress:
    | ((p: {
        percent?: number;
        received: number;
        total?: number;
        speedBps?: number;
      }) => void)
    | undefined,
  fraction: number,
) {
  const value =
    typeof fraction === "number" && Number.isFinite(fraction)
      ? Math.max(0, Math.min(1, fraction))
      : 0;
  onProgress?.({ percent: value, received: value > 0 ? 1 : 0, total: 1 });
}

async function httpJson(url: string, init?: any) {
  const fetchFn = Runtime.fetch;
  if (!fetchFn) throw new Error("运行时没有 fetch");
  const AbortControllerCtor = (globalThis as any).AbortController;
  const controller =
    typeof AbortControllerCtor === "function"
      ? new AbortControllerCtor()
      : null;
  const timer = setTimeout(() => {
    try {
      controller?.abort();
    } catch {}
  }, HTTP_TIMEOUT_MS);
  let res: any;
  try {
    res = await fetchFn(
      url,
      controller ? { ...(init ?? {}), signal: controller.signal } : init,
    );
  } catch (error: any) {
    const raw = String(error?.message ?? error ?? "");
    if (raw.includes("AbortError") || raw.includes("aborted")) {
      throw new Error(
        `请求超时：${Math.round(HTTP_TIMEOUT_MS / 1000)} 秒内未完成`,
      );
    }
    throw new Error(`网络请求失败：${raw || "未知错误"}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`请求失败：${res.status} ${res.statusText}`);
  const json = await res.json();
  return { json, headers: res.headers };
}

async function fetchLatestAssetFromGithub(args: {
  owner: string;
  repo: string;
  tag?: string;
  assetNameExact?: string;
  assetNameGlob?: string;
  releaseTagPattern?: RegExp;
  token?: string;
}): Promise<RemoteAsset | undefined> {
  const headers: Record<string, string> = {
    "User-Agent": "scripting",
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (args.token) headers["Authorization"] = `Bearer ${args.token}`;

  const url = args.tag
    ? `https://api.github.com/repos/${args.owner}/${args.repo}/releases/tags/${args.tag}`
    : `https://api.github.com/repos/${args.owner}/${args.repo}/releases`;

  const { json } = await httpJson(url, { headers });
  const releases = Array.isArray(json) ? json : [json];
  const re = args.assetNameGlob ? globToRegExp(args.assetNameGlob) : undefined;

  for (const rel of releases) {
    const releaseTag = String(rel?.tag_name ?? "").trim();
    if (args.releaseTagPattern && !args.releaseTagPattern.test(releaseTag))
      continue;
    const assets = rel?.assets ?? [];
    for (const a of assets) {
      const name = a?.name;
      if (!name) continue;
      if (args.assetNameExact && name !== args.assetNameExact) continue;
      if (re && !re.test(name)) continue;
      return {
        name,
        url: a.browser_download_url,
        updatedAt: a.updated_at,
        tag: rel.tag_name,
        body: rel.body,
        remoteIdOrSha: pickGithubSha256FromDigest(a?.digest),
        size: typeof a?.size === "number" ? a.size : undefined,
      };
    }
  }
  return undefined;
}

function fullPackPattern(cfg: AppConfig): string {
  return cfg.schemeEdition === "traditional"
    ? "Trad-FullPack.zip"
    : "Simp-FullPack.zip";
}

function getResolvedReleaseSource(cfg: AppConfig): AppConfig["releaseSource"] {
  if (cfg.releaseSource === "zrmfans") {
    if (cfg.schemeEdition === "traditional") return "github";
    return "zrmfans";
  }
  return "github";
}

async function fetchLatestGithubReleaseInfo(cfg: AppConfig): Promise<{
  tag?: string;
  body?: string;
  updatedAt?: string;
}> {
  const headers: Record<string, string> = {
    "User-Agent": "scripting",
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (cfg.githubToken) headers["Authorization"] = `Bearer ${cfg.githubToken}`;
  const { json } = await httpJson(
    `https://api.github.com/repos/${OWNER}/${GH_REPO}/releases/latest`,
    { headers },
  );
  return {
    tag: json?.tag_name,
    body: json?.body,
    updatedAt: json?.published_at ?? json?.created_at,
  };
}

async function fetchLatestFullAsset(
  cfg: AppConfig,
): Promise<RemoteAsset | undefined> {
  const exact = fullPackPattern(cfg);
  const source = getResolvedReleaseSource(cfg);

  if (source === "zrmfans") {
    const rel = await fetchLatestGithubReleaseInfo(cfg).catch(() => ({}));
    return {
      name: "Simp-FullPack.zip",
      url: "https://share.pfeiwu.com/Simp-FullPack.zip",
      tag: rel.tag ?? "pfeiwu-direct",
      body: rel.body ?? "",
      updatedAt: rel.updatedAt,
      remoteIdOrSha: "pfeiwu:simp-fullpack",
      size: undefined,
    };
  }

  return fetchLatestAssetFromGithub({
    owner: OWNER,
    repo: GH_REPO,
    assetNameExact: exact,
    token: cfg.githubToken,
  });
}

async function resolveRimeDir(cfg: AppConfig): Promise<string> {
  return await assertInstallPathAccess(cfg);
}

// ===== 统一检查：方案/词库 =====
export async function checkAllUpdates(
  cfg: AppConfig,
): Promise<AllUpdateResult> {
  const asset = await fetchLatestFullAsset(cfg).catch(() => undefined);
  if (asset && !asset.remoteIdOrSha) {
    asset.remoteIdOrSha = asset.tag ?? asset.name;
  }

  // 既然是 FullPack，方案和词库共用同一个资产
  return { scheme: asset, dict: asset };
}

// ===== 部署 =====
async function deployIfEnabled(
  cfg: AppConfig,
  onStage?: (s: string) => void,
  onLog?: (s: string) => void,
) {
  if (cfg.autoDeployAfterDownload === false) return;
  const installRoot = await resolveRimeDir(cfg);
  const buildDir = Path.join(installRoot, "build");
  onStage?.("部署前清理 build…");
  onLog?.(`删除 build 目录：${buildDir}`);
  await removeDirSafe(buildDir);
  for (let i = 3; i >= 1; i--) {
    onStage?.(`部署倒计时：${i}s`);
    await sleep(1000);
  }
  onStage?.("触发部署中…");
  await deployHamster(cfg.inputMethod);
}

export async function deployInputMethod(
  cfg: AppConfig,
  onStage?: (s: string) => void,
  onLog?: (s: string) => void,
) {
  const installRoot = await resolveRimeDir(cfg);
  const buildDir = Path.join(installRoot, "build");
  onLog?.(`删除 build 目录：${buildDir}`);
  await removeDirSafe(buildDir);
  for (let i = 3; i >= 1; i--) {
    onStage?.(`部署倒计时：${i}s`);
    await sleep(1000);
  }
  onStage?.("触发部署中…");
  await deployHamster(cfg.inputMethod);
  onStage?.("部署完成");
}

// ===== 更新入口 =====

export async function updateScheme(
  cfg: AppConfig,
  params: {
    onStage?: (s: string) => void;
    onLog?: (s: string) => void;
    onProgress?: (p: {
      percent?: number;
      received: number;
      total?: number;
      speedBps?: number;
    }) => void;
    autoDeploy?: boolean;
  },
) {
  params.onStage?.("解析目录...");
  const { engine } = await detectRimeDir(cfg);
  const installDir = await assertInstallPathAccess(cfg);

  const latest = await fetchLatestFullAsset(cfg);
  if (!latest?.url) throw new Error("未找到可用的魔然方案资产");
  params.onLog?.(`远程方案资产：${latest.name}`);
  params.onLog?.(`下载地址：${latest.url}`);

  await ensureDir(installDir);
  await removeDirSafe(Path.join(installDir, "UpdateCache"));
  const zipPath = tempDownloadPath(latest.name);
  await removePathLoose(zipPath);

  try {
    params.onStage?.("下载中...");
    emitProgress(params.onProgress, 0);
    try {
      await downloadWithProgress(
        latest.url,
        zipPath,
        (p) => {
          emitProgress(
            params.onProgress,
            typeof p?.percent === "number" ? p.percent : 0,
          );
        },
        (e) => {
          if (e.type === "retrying") {
            params.onStage?.(`下载中（重试 ${e.attempt}/${e.maxAttempts}）...`);
            params.onLog?.(
              `下载出现波动，准备重试：${e.attempt}/${e.maxAttempts}`,
            );
          }
        },
      );
    } catch (error: any) {
      params.onLog?.(`下载失败：${String(error?.message ?? error)}`);
      throw error;
    }

    const expectedSize = pickExpectedSize(latest);
    if (expectedSize) {
      const fm = FM();
      const actualSize = await getFileSize(fm, zipPath);
      if (
        actualSize > 0 &&
        Math.abs(actualSize - expectedSize) > expectedSize * 0.05
      ) {
        throw new Error(
          `下载文件大小不匹配（期望 ${expectedSize} 字节，实际 ${actualSize} 字节）`,
        );
      }
    }

    const exclude = getExcludePatterns(cfg);
    params.onStage?.("清理旧文件中…");
    emitProgress(params.onProgress, 0);
    const removed = await removeExtractedFiles({
      installRoot: installDir,
      kind: "scheme",
      compareRoot: installDir,
      excludePatterns: exclude,
      onRemovedFile: (path) => params.onLog?.(`删除旧文件：${path}`),
      onSkippedFile: (path, reason) => {
        if (reason === "excluded") params.onLog?.(`跳过排除文件：${path}`);
      },
      onProgress: (done, total) =>
        emitProgress(params.onProgress, total > 0 ? done / total : 1),
    });
    if (removed > 0) {
      params.onStage?.(`已清理旧文件：${removed} 个`);
    }
    params.onStage?.("解压中...");
    emitProgress(params.onProgress, 0);
    const copied = new Set<string>();
    await unzipToDirWithOverwrite(zipPath, installDir, {
      excludePatterns: exclude,
      onCopiedFile: (dstPath) => {
        copied.add(String(dstPath));
        params.onLog?.(`写入文件：${String(dstPath)}`);
      },
      onSkippedFile: (srcPath) => {
        params.onLog?.(`跳过排除文件：${String(srcPath)}`);
      },
      onProgress: (done, total) =>
        emitProgress(params.onProgress, total > 0 ? done / total : 1),
    });
    setExtractedFiles(installDir, "scheme", Array.from(copied));
    params.onLog?.(`方案全包写入完成：${copied.size} 个文件`);
    emitProgress(params.onProgress, 1);
  } finally {
    await removePathLoose(zipPath);
  }

  // 记录版本信息
  const remoteIdOrSha = latest.remoteIdOrSha ?? latest.tag ?? latest.name;
  const source = getResolvedReleaseSource(cfg);
  await setSchemeMeta({
    installRoot: installDir,
    bookmarkName: cfg.hamsterBookmarkName,
    fileName: latest.name,
    schemeEdition: cfg.schemeEdition,
    inputMethod: cfg.inputMethod,
    tag: latest.tag,
    updatedAt: latest.updatedAt ?? new Date().toISOString(),
    remoteIdOrSha,
    source,
  });

  // 同时也更新词库元数据，因为是全包更新
  await setDictMeta({
    installRoot: installDir,
    bookmarkName: cfg.hamsterBookmarkName,
    fileName: latest.name,
    inputMethod: cfg.inputMethod,
    tag: latest.tag,
    updatedAt: latest.updatedAt ?? new Date().toISOString(),
    remoteIdOrSha,
    source,
  });

  if (params.autoDeploy)
    await deployIfEnabled(cfg, params.onStage, params.onLog);
  return {
    engine,
    installRoot: installDir,
    assetName: latest.name,
    tag: latest.tag,
    updatedAt: latest.updatedAt,
    remoteIdOrSha,
  };
}

export async function updateDict(
  cfg: AppConfig,
  params: {
    onStage?: (s: string) => void;
    onLog?: (s: string) => void;
    onProgress?: (p: {
      percent?: number;
      received: number;
      total?: number;
      speedBps?: number;
    }) => void;
    autoDeploy?: boolean;
  },
) {
  // 魔然方案通过 FullPack 更新，词库已包含在内
  return await updateScheme(cfg, params);
}

export async function updateModel(
  cfg: AppConfig,
  params: {
    onStage?: (s: string) => void;
    onLog?: (s: string) => void;
    onProgress?: (p: {
      percent?: number;
      received: number;
      total?: number;
      speedBps?: number;
    }) => void;
    autoDeploy?: boolean;
  },
) {
  params.onStage?.("魔然方案暂无模型更新");
  return undefined;
}

// ===== 自动更新 =====
export async function autoUpdateAll(
  cfg: AppConfig,
  params: {
    onStage?: (s: string) => void;
    onLog?: (s: string) => void;
    onProgress?: (p: {
      percent?: number;
      received: number;
      total?: number;
      speedBps?: number;
    }) => void;
  },
  prechecked?: AllUpdateResult,
  preDecision?: UpdateDecision,
): Promise<AutoUpdateRunResult> {
  params.onStage?.("自动更新：检查更新中…");
  const r = prechecked ?? (await checkAllUpdates(cfg));
  const installRoot = await resolveRimeDir(cfg);
  const meta = await loadMetaAsync(installRoot, cfg.hamsterBookmarkName);

  // 统一检查资产
  const remoteMark = normalizeMark(
    r.scheme?.remoteIdOrSha ?? r.scheme?.tag ?? r.scheme?.name,
  );
  const localMark = normalizeMark(
    meta.scheme?.remoteIdOrSha ?? meta.scheme?.remoteTagOrName,
  );

  const needUpdate =
    typeof preDecision?.scheme === "boolean"
      ? preDecision.scheme
      : !!(r.scheme && remoteMark && localMark !== remoteMark);

  if (!needUpdate) {
    params.onStage?.("自动更新：已是最新，无需更新");
    return {
      remote: r,
      updated: { scheme: false, dict: false, model: false },
      didUpdate: false,
      didDeploy: false,
    };
  }

  // 执行更新
  await updateScheme(cfg, {
    onStage: (s) => params.onStage?.(`全量更新：${s}`),
    onLog: (s) => params.onLog?.(`[全量] ${s}`),
    onProgress: params.onProgress,
    autoDeploy: false,
  });

  await deployIfEnabled(cfg, params.onStage, params.onLog);

  params.onStage?.("自动更新：完成");
  return {
    remote: r,
    updated: { scheme: true, dict: true, model: false },
    didUpdate: true,
    didDeploy: cfg.autoDeployAfterDownload !== false,
  };
}
