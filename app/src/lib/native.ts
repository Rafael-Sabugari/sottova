/** Ponte com o processo Rust (Tauri). Fora do Tauri (navegador/testes) vira no-op. */
import { invoke } from "@tauri-apps/api/core";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function invokeSafe<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isTauri()) return null;
  return invoke<T>(cmd, args);
}

export interface CaptureStatus {
  capturing: boolean;
  paused: boolean;
  backend: string;
  system_audio: boolean;
  microphone: boolean;
  error: string | null;
}

export const native = {
  startCapture: (meetingId: string) => invokeSafe<CaptureStatus>("start_capture", { meetingId }),
  pauseCapture: () => invokeSafe<CaptureStatus>("pause_capture"),
  resumeCapture: () => invokeSafe<CaptureStatus>("resume_capture"),
  stopCapture: () => invokeSafe<CaptureStatus>("stop_capture"),
  captureStatus: () => invokeSafe<CaptureStatus>("capture_status"),
  showOverlay: () => invokeSafe<void>("show_overlay"),
  hideOverlay: () => invokeSafe<void>("hide_overlay"),
  showMain: () => invokeSafe<void>("show_main"),
  contentProtection: () => invokeSafe<{ supported: boolean; note: string }>("content_protection_info"),
};
