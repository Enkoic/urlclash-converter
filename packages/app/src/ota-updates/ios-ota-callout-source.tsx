import AsyncStorage from "@react-native-async-storage/async-storage";
import { Gift } from "lucide-react-native";
import { useEffect, useRef } from "react";
import { Alert, AppState } from "react-native";
import { useTranslation } from "react-i18next";
import { useUnistyles } from "react-native-unistyles";
import { openChangelog } from "@/changelog";
import { SidebarCalloutDescriptionText } from "@/components/sidebar-callout";
import { useSidebarCallouts } from "@/contexts/sidebar-callout-context";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useIosOtaUpdater } from "@/ota-updates/ios-ota-updater";

const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const FOREGROUND_RECHECK_MIN_AGE_MS = 10 * 60 * 1000;
const PROMPTED_RELEASE_STORAGE_KEY = "paseo2g:prompted-ota-release";

function isChineseLocale(lang: string | undefined): boolean {
  return typeof lang === "string" && lang.toLowerCase().startsWith("zh");
}

export function IosOtaUpdateCalloutSource() {
  const { i18n } = useTranslation();
  const callouts = useSidebarCallouts();
  const { theme } = useUnistyles();
  const {
    enabled,
    hasUpdate,
    availableUpdate,
    isInstalling,
    lastCheckedAt,
    checkForUpdates,
    installUpdate,
  } = useIosOtaUpdater();

  const lastCheckedRef = useRef<number | null>(lastCheckedAt);
  lastCheckedRef.current = lastCheckedAt;
  const promptedInMemoryRef = useRef<string | null>(null);

  const handleInstall = useStableEvent(() => {
    void installUpdate();
  });

  useEffect(() => {
    if (!enabled) return;

    void checkForUpdates({ silent: true });

    const intervalId = setInterval(() => {
      void checkForUpdates({ silent: true });
    }, CHECK_INTERVAL_MS);

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") return;
      const prev = lastCheckedRef.current;
      if (prev === null || Date.now() - prev >= FOREGROUND_RECHECK_MIN_AGE_MS) {
        void checkForUpdates({ silent: true });
      }
    });

    return () => {
      clearInterval(intervalId);
      appStateSub.remove();
    };
  }, [checkForUpdates, enabled]);

  useEffect(() => {
    if (!enabled || !hasUpdate || !availableUpdate) return;
    const zh = isChineseLocale(i18n.language);
    const versionTag = `v${availableUpdate.version}`;
    const releaseKey = `${availableUpdate.version}:${availableUpdate.otaRevision}`;

    const cleanupCallout = callouts.show({
      id: "ios-ota-update",
      dismissalKey: `ios-ota-update:${releaseKey}`,
      priority: 200,
      title: zh ? `发现新版本 ${versionTag}` : `Update available (${versionTag})`,
      description: (
        <SidebarCalloutDescriptionText>
          {availableUpdate.notes ??
            (zh
              ? "Paseo 2G 新版已构建就绪，点击「立即升级」即可原位覆盖安装。"
              : "A new Paseo 2G build is ready for one-tap in-place installation.")}
        </SidebarCalloutDescriptionText>
      ),
      icon: <Gift size={theme.iconSize.sm} color={theme.colors.foregroundMuted} />,
      variant: "default",
      actions: [
        {
          label: zh ? "更新日志" : "What's new",
          onPress: openChangelog,
          variant: "secondary",
        },
        {
          label: isInstalling
            ? zh
              ? "正在调起安装…"
              : "Opening installer…"
            : zh
              ? "立即升级"
              : "Upgrade now",
          onPress: handleInstall,
          variant: "primary",
          disabled: isInstalling,
        },
      ],
      testID: "ios-ota-update-callout",
    });

    if (promptedInMemoryRef.current !== releaseKey) {
      promptedInMemoryRef.current = releaseKey;
      void AsyncStorage.getItem(PROMPTED_RELEASE_STORAGE_KEY)
        .then((stored) => {
          if (stored === releaseKey) return;
          void AsyncStorage.setItem(PROMPTED_RELEASE_STORAGE_KEY, releaseKey).catch(
            () => undefined,
          );
          Alert.alert(
            zh ? `发现 Paseo 2G 新版本 ${versionTag}` : `Paseo 2G ${versionTag} Available`,
            availableUpdate.notes ??
              (zh
                ? "新版已准备就绪，点击「立即升级」将直接弹出系统安装框完成原位覆盖更新（保留所有连接与会话记录）。"
                : "Tap Upgrade to trigger native iOS in-place installation while keeping all paired hosts and chats."),
            [
              {
                text: zh ? "稍后" : "Later",
                style: "cancel",
              },
              {
                text: zh ? "立即升级" : "Upgrade",
                onPress: () => {
                  void installUpdate();
                },
              },
            ],
          );
        })
        .catch(() => undefined);
    }

    return cleanupCallout;
  }, [
    availableUpdate,
    callouts,
    enabled,
    handleInstall,
    hasUpdate,
    i18n.language,
    installUpdate,
    isInstalling,
    theme.colors.foregroundMuted,
    theme.iconSize.sm,
  ]);

  return null;
}
