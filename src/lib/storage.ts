import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { Preferences } from "@capacitor/preferences";

export type RefreshMode = "auto" | "120" | "60";
export type ViewMode = "grid" | "list";
export type AddMenuMode = "popover" | "radial";

export interface AppSettings {
  token: string;
  driveId: string;
  driveName: string;
  refreshMode: RefreshMode;
  viewMode: ViewMode;
  addMenuMode: AddMenuMode;
}

const STORAGE_KEY = "kdrive_media_settings_v1";

const DEFAULT_SETTINGS: AppSettings = {
  token: "",
  driveId: "",
  driveName: "",
  refreshMode: "auto",
  viewMode: "grid",
  addMenuMode: "popover",
};

export async function loadSettings(): Promise<AppSettings> {
  try {
    if (Capacitor.isNativePlatform()) {
      const { value } = await Preferences.get({ key: STORAGE_KEY });
      if (value) return { ...DEFAULT_SETTINGS, ...JSON.parse(value) };
    } else {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    // Fallback cleanly to defaults if storage is corrupted
  }
  return { ...DEFAULT_SETTINGS };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const serialized = JSON.stringify(settings);
  if (Capacitor.isNativePlatform()) {
    await Preferences.set({ key: STORAGE_KEY, value: serialized });
  } else {
    localStorage.setItem(STORAGE_KEY, serialized);
  }
}

export async function triggerLightHaptic(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    // Ignore unsupported devices
  }
}
