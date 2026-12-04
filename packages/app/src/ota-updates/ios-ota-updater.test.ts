import { describe, expect, it, vi } from "vitest";
import {
  buildItmsServicesInstallUrl,
  compareSemverVersions,
  createIosOtaUpdater,
  isRemoteOtaReleaseNewer,
} from "./ios-ota-updater";

describe("ios-ota-updater", () => {
  it("compares semantic versions and prereleases accurately", () => {
    expect(compareSemverVersions("0.19.1", "0.18.2")).toBe(1);
    expect(compareSemverVersions("0.18.2", "0.19.1")).toBe(-1);
    expect(compareSemverVersions("0.19.1", "0.19.1")).toBe(0);
    expect(compareSemverVersions("v0.19.1", "0.19.1-beta.1")).toBe(1);
    expect(compareSemverVersions("0.19.1-beta.1", "0.19.1-beta.2")).toBe(-1);
    expect(compareSemverVersions("0.20.0", "0.19.9")).toBe(1);
  });

  it("detects both newer upstream versions and same-version otaRevision bumps", () => {
    expect(
      isRemoteOtaReleaseNewer({
        currentVersion: "0.19.1",
        currentOtaRevision: 1,
        remote: { version: "0.19.1", otaRevision: 1 },
      }),
    ).toBe(false);

    expect(
      isRemoteOtaReleaseNewer({
        currentVersion: "0.19.1",
        currentOtaRevision: 1,
        remote: { version: "0.19.1", otaRevision: 2 },
      }),
    ).toBe(true);

    expect(
      isRemoteOtaReleaseNewer({
        currentVersion: "0.19.1",
        currentOtaRevision: 2,
        remote: { version: "0.19.2", otaRevision: 1 },
      }),
    ).toBe(true);
  });

  it("checks version.json and opens itms-services:// manifest on installUpdate", async () => {
    const openedUrls: string[] = [];
    const manifestUrl = "https://frp.echoic.top/paseo-ota/p2g-d6b2fc899cd9e010/manifest.plist";
    const updater = createIosOtaUpdater({
      getCurrentVersion: () => "0.19.1",
      getConfig: () => ({
        enabled: true,
        versionUrl: "https://frp.echoic.top/paseo-ota/p2g-d6b2fc899cd9e010/version.json",
        manifestUrl,
        pageUrl: "https://frp.echoic.top/paseo-ota/p2g-d6b2fc899cd9e010/",
        currentOtaRevision: 1,
      }),
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            version: "0.19.2",
            otaRevision: 1,
            manifestUrl,
            notes: "New release",
          }),
        }) as Response) as typeof fetch,
      openUrl: async (url) => {
        openedUrls.push(url);
      },
      now: () => 1700000000000,
    });

    const release = await updater.checkForUpdates();
    expect(release?.version).toBe("0.19.2");
    expect(updater.getSnapshot().status).toBe("available");

    const ok = await updater.installUpdate();
    expect(ok).toBe(true);
    expect(openedUrls).toEqual([buildItmsServicesInstallUrl(manifestUrl)]);
  });
});
