import Constants from "expo-constants";
import { useCallback, useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import { isWeb } from "@/constants/platform";
import { resolveAppVersion } from "@/utils/app-version";

export const DEFAULT_IOS_OTA_BASE_URL =
  "https://frp.echoic.top/paseo-ota/p2g-d6b2fc899cd9e010";
export const DEFAULT_IOS_OTA_VERSION_URL = `${DEFAULT_IOS_OTA_BASE_URL}/version.json`;
export const DEFAULT_IOS_OTA_MANIFEST_URL = `${DEFAULT_IOS_OTA_BASE_URL}/manifest.plist`;
export const DEFAULT_IOS_OTA_PAGE_URL = `${DEFAULT_IOS_OTA_BASE_URL}/`;

const CHECK_TIMEOUT_MS = 12_000;

export interface IosOtaConfig {
  enabled: boolean;
  versionUrl: string;
  manifestUrl: string;
  pageUrl: string;
  currentOtaRevision: number;
}

export interface IosOtaRemoteRelease {
  version: string;
  otaRevision: number;
  manifestUrl: string;
  pageUrl: string;
  publishedAt: string | null;
  notes: string | null;
}

export type IosOtaUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "upToDate"
  | "installing"
  | "error";

export interface IosOtaUpdaterSnapshot {
  status: IosOtaUpdateStatus;
  currentVersion: string | null;
  currentOtaRevision: number;
  availableUpdate: IosOtaRemoteRelease | null;
  lastCheckedAt: number | null;
  errorMessage: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toPositiveInt(value: unknown, fallback = 1): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  }
  return fallback;
}

export function getIosOtaConfig(): IosOtaConfig {
  const extra = isRecord(Constants.expoConfig?.extra) ? Constants.expoConfig.extra : {};
  const versionUrl = toNonEmptyString(extra.iosOtaVersionUrl) ?? DEFAULT_IOS_OTA_VERSION_URL;
  const manifestUrl = toNonEmptyString(extra.iosOtaManifestUrl) ?? DEFAULT_IOS_OTA_MANIFEST_URL;
  const pageUrl = toNonEmptyString(extra.iosOtaPageUrl) ?? DEFAULT_IOS_OTA_PAGE_URL;
  const currentOtaRevision = toPositiveInt(extra.iosOtaRevision, 1);
  const enabled = !isWeb && Platform.OS === "ios" && versionUrl.startsWith("https://");
  return {
    enabled,
    versionUrl,
    manifestUrl,
    pageUrl,
    currentOtaRevision,
  };
}

export function isIosOtaUpdaterEnabled(): boolean {
  return getIosOtaConfig().enabled;
}

function parseSemverParts(raw: string): { core: number[]; prerelease: string[] } {
  const cleaned = raw.trim().replace(/^v/i, "").split("+")[0] ?? "";
  const dashIndex = cleaned.indexOf("-");
  const corePart = dashIndex === -1 ? cleaned : cleaned.slice(0, dashIndex);
  const prePart = dashIndex === -1 ? "" : cleaned.slice(dashIndex + 1);
  const core = corePart
    .split(".")
    .map((seg) => {
      const n = Number.parseInt(seg, 10);
      return Number.isFinite(n) ? n : 0;
    });
  const prerelease = prePart ? prePart.split(".").filter(Boolean) : [];
  return { core, prerelease };
}

/**
 * Returns > 0 if `a > b`, < 0 if `a < b`, and 0 if equal.
 */
export function compareSemverVersions(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const maxLen = Math.max(pa.core.length, pb.core.length, 3);
  for (let i = 0; i < maxLen; i += 1) {
    const va = pa.core[i] ?? 0;
    const vb = pb.core[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  // Normal release > prerelease (e.g. 0.19.1 > 0.19.1-beta.1)
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const preLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < preLen; i += 1) {
    const sa = pa.prerelease[i];
    const sb = pb.prerelease[i];
    if (sa === undefined) return -1;
    if (sb === undefined) return 1;
    if (sa === sb) continue;
    const na = /^\d+$/.test(sa) ? Number.parseInt(sa, 10) : null;
    const nb = /^\d+$/.test(sb) ? Number.parseInt(sb, 10) : null;
    if (na !== null && nb !== null) return na > nb ? 1 : -1;
    return sa > sb ? 1 : -1;
  }
  return 0;
}

export function isRemoteOtaReleaseNewer(input: {
  currentVersion: string | null;
  currentOtaRevision: number;
  remote: Pick<IosOtaRemoteRelease, "version" | "otaRevision">;
}): boolean {
  if (!input.currentVersion) return false;
  const cmp = compareSemverVersions(input.remote.version, input.currentVersion);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  return input.remote.otaRevision > input.currentOtaRevision;
}

export function parseIosOtaVersionPayload(
  raw: unknown,
  defaults: { manifestUrl: string; pageUrl: string },
): IosOtaRemoteRelease {
  if (!isRecord(raw)) {
    throw new Error("Invalid OTA version payload.");
  }
  const version = toNonEmptyString(raw.version);
  if (!version) {
    throw new Error("Missing version in OTA metadata.");
  }
  const manifestUrl = toNonEmptyString(raw.manifestUrl) ?? defaults.manifestUrl;
  if (!manifestUrl.startsWith("https://")) {
    throw new Error("OTA manifest URL must use HTTPS.");
  }
  const pageUrl = toNonEmptyString(raw.pageUrl) ?? defaults.pageUrl;
  return {
    version: version.replace(/^v/i, ""),
    otaRevision: toPositiveInt(raw.otaRevision, 1),
    manifestUrl,
    pageUrl,
    publishedAt: toNonEmptyString(raw.publishedAt),
    notes: toNonEmptyString(raw.notes),
  };
}

export function buildItmsServicesInstallUrl(manifestUrl: string): string {
  return `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}`;
}

export interface CreateIosOtaUpdaterDeps {
  fetchImpl?: typeof fetch;
  openUrl?: (url: string) => Promise<unknown>;
  getCurrentVersion?: () => string | null;
  getConfig?: () => IosOtaConfig;
  now?: () => number;
}

export interface IosOtaUpdater {
  getSnapshot: () => IosOtaUpdaterSnapshot;
  subscribe: (listener: () => void) => () => void;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<IosOtaRemoteRelease | null>;
  installUpdate: () => Promise<boolean>;
}

export function createIosOtaUpdater(deps: CreateIosOtaUpdaterDeps = {}): IosOtaUpdater {
  const fetchFn = deps.fetchImpl ?? fetch;
  const openUrl = deps.openUrl ?? ((url: string) => Linking.openURL(url));
  const getCurrentVersion = deps.getCurrentVersion ?? resolveAppVersion;
  const getConfig = deps.getConfig ?? getIosOtaConfig;
  const now = deps.now ?? (() => Date.now());

  const initialCfg = getConfig();
  let snapshot: IosOtaUpdaterSnapshot = {
    status: "idle",
    currentVersion: getCurrentVersion(),
    currentOtaRevision: initialCfg.currentOtaRevision,
    availableUpdate: null,
    lastCheckedAt: null,
    errorMessage: null,
  };

  const listeners = new Set<() => void>();
  let inFlightCheck: Promise<IosOtaRemoteRelease | null> | null = null;

  function emit(patch: Partial<IosOtaUpdaterSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) {
      listener();
    }
  }

  async function checkForUpdates(
    options: { silent?: boolean } = {},
  ): Promise<IosOtaRemoteRelease | null> {
    const cfg = getConfig();
    if (!cfg.enabled) return null;
    if (inFlightCheck) return inFlightCheck;

    const silent = options.silent === true;
    const prevAvailable = snapshot.availableUpdate;
    if (!silent || snapshot.status === "idle") {
      emit({
        status: "checking",
        currentVersion: getCurrentVersion(),
        currentOtaRevision: cfg.currentOtaRevision,
        errorMessage: null,
      });
    }

    const task = (async (): Promise<IosOtaRemoteRelease | null> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
      try {
        const separator = cfg.versionUrl.includes("?") ? "&" : "?";
        const url = `${cfg.versionUrl}${separator}t=${now()}`;
        const response = await fetchFn(url, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "Cache-Control": "no-cache",
            Pragma: "no-cache",
          },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const json: unknown = await response.json();
        const remote = parseIosOtaVersionPayload(json, {
          manifestUrl: cfg.manifestUrl,
          pageUrl: cfg.pageUrl,
        });
        const currentVersion = getCurrentVersion();
        const hasUpdate = isRemoteOtaReleaseNewer({
          currentVersion,
          currentOtaRevision: cfg.currentOtaRevision,
          remote,
        });
        emit({
          status: hasUpdate ? "available" : "upToDate",
          currentVersion,
          currentOtaRevision: cfg.currentOtaRevision,
          availableUpdate: hasUpdate ? remote : null,
          lastCheckedAt: now(),
          errorMessage: null,
        });
        return hasUpdate ? remote : null;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (silent && prevAvailable) {
          emit({ status: "available", availableUpdate: prevAvailable });
          return prevAvailable;
        }
        if (silent) {
          emit({ status: snapshot.lastCheckedAt ? "upToDate" : "idle" });
          return null;
        }
        emit({
          status: "error",
          errorMessage: message,
          lastCheckedAt: now(),
        });
        return null;
      } finally {
        clearTimeout(timeoutId);
        inFlightCheck = null;
      }
    })();

    inFlightCheck = task;
    return task;
  }

  async function installUpdate(): Promise<boolean> {
    const cfg = getConfig();
    if (!cfg.enabled) return false;
    const target = snapshot.availableUpdate;
    const manifestUrl = target?.manifestUrl ?? cfg.manifestUrl;
    const pageUrl = target?.pageUrl ?? cfg.pageUrl;
    const itmsUrl = buildItmsServicesInstallUrl(manifestUrl);

    emit({ status: "installing", errorMessage: null });
    try {
      await openUrl(itmsUrl);
      emit({
        status: target ? "available" : "upToDate",
      });
      return true;
    } catch {
      try {
        await openUrl(pageUrl);
        emit({
          status: target ? "available" : "upToDate",
        });
        return true;
      } catch (fallbackErr) {
        emit({
          status: "error",
          errorMessage:
            fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
        });
        return false;
      }
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    checkForUpdates,
    installUpdate,
  };
}

let sharedIosOtaUpdater: IosOtaUpdater | null = null;

export function getSharedIosOtaUpdater(): IosOtaUpdater {
  if (!sharedIosOtaUpdater) {
    sharedIosOtaUpdater = createIosOtaUpdater();
  }
  return sharedIosOtaUpdater;
}

export function useIosOtaUpdater() {
  const updater = getSharedIosOtaUpdater();
  const snapshot = useSyncExternalStore(
    updater.subscribe,
    updater.getSnapshot,
    updater.getSnapshot,
  );
  const enabled = isIosOtaUpdaterEnabled();

  const checkForUpdates = useCallback(
    (options?: { silent?: boolean }) => updater.checkForUpdates(options),
    [updater],
  );
  const installUpdate = useCallback(() => updater.installUpdate(), [updater]);

  return {
    enabled,
    ...snapshot,
    isChecking: snapshot.status === "checking",
    isInstalling: snapshot.status === "installing",
    hasUpdate: snapshot.status === "available" && snapshot.availableUpdate !== null,
    checkForUpdates,
    installUpdate,
  };
}
