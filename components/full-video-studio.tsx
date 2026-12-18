"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type DisplayItem, type MediaItem } from "@/lib/api";
import { FILE_UPLOAD } from "@/lib/file-upload";
import {
  buildFullVideoPlaylistPayload,
  defaultVideoBoardName,
  FULL_VIDEO_MAX_NAME,
  readyLibraryVideos,
  videoPreviewOrientation,
} from "@/lib/full-video";
import { useT } from "@/lib/i18n/client";
import { sameLibraryVideo } from "@/lib/media-dupes";
import { isProcessingMediaStatus, isReadyMediaStatus } from "@/lib/media-ready";
import { blobToBase64, prepareVideo, uploadToSignedUrl } from "@/lib/prepare-video";
import { publishSavedCopyForTargets } from "@/lib/screen-actions-ui";
import { screenChoices, screensToAssign } from "@/lib/show-on-screens";

const STYLES = `
.fv-choice-grid { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); margin-top: 20px; }
@media (min-width: 720px) { .fv-choice-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.fv-choice-card { display: flex; flex-direction: column; gap: 12px; padding: 20px; border-radius: 16px; border: 1px solid var(--color-line); background: #fff; text-align: left; cursor: pointer; transition: border-color .15s, box-shadow .15s, transform .15s; }
.fv-choice-card:hover { border-color: var(--color-primary); box-shadow: 0 10px 26px rgb(74 47 189 / .10); transform: translateY(-2px); }
.fv-choice-card:focus-visible { outline: 3px solid var(--color-primary); outline-offset: 2px; }
.fv-choice-visual { aspect-ratio: 16 / 9; border-radius: 10px; display: grid; place-items: center; overflow: hidden; }
.fv-choice-visual.is-blank { border: 2px dashed var(--color-line); background: #faf9f6; color: var(--color-muted); font-size: 28px; font-weight: 700; }
.fv-choice-visual.is-video { background: #10131c; color: #fff; position: relative; }
.fv-choice-play { width: 52px; height: 52px; border-radius: 999px; background: var(--color-primary); color: #fff; display: grid; place-items: center; box-shadow: 0 8px 20px rgb(0 0 0 / .35); }
.fv-choice-badge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 999px; background: #f3effc; color: var(--color-primary); font-size: 12px; font-weight: 700; align-self: flex-start; }
.fv-studio-grid { display: grid; gap: 20px; grid-template-columns: minmax(0, 1fr); margin-top: 20px; }
@media (min-width: 1024px) { .fv-studio-grid { grid-template-columns: minmax(340px, 420px) minmax(0, 1fr); align-items: start; } }
.fv-tv-stage { background: #090b10; border-radius: 14px; overflow: hidden; display: grid; place-items: center; box-shadow: 0 12px 28px rgb(11 18 32 / .16); }
.fv-tv-stage.is-landscape { aspect-ratio: 16 / 9; width: 100%; }
.fv-tv-stage.is-portrait { aspect-ratio: 9 / 16; width: min(100%, 340px); margin-inline: auto; }
.fv-tv-stage video { width: 100%; height: 100%; object-fit: contain; display: block; background: #000; }
.fv-progress-track { height: 6px; border-radius: 999px; background: var(--color-line); overflow: hidden; }
.fv-progress-bar { height: 100%; background: var(--color-primary); transition: width .15s linear; }
.fv-screen-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-line); border-radius: 10px; background: #fff; cursor: pointer; }
.fv-screen-row:has(input:checked) { border-color: var(--color-primary); background: #f8f5ff; }
`;

/**
 * Two-option chooser shown when the user picks "Start from scratch" in Menu Boards:
 * either a blank text/photo board or a full-screen video with nothing else on screen.
 */
export function ScratchChoice({ onBlank, onFullVideo, onBack }: {
  onBlank: () => void;
  onFullVideo: () => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <section className="mb-6" data-testid="scratch-choice" aria-labelledby="fv-scratch-title">
      <style>{STYLES}</style>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="fv-scratch-title" className="font-display text-2xl font-bold">{t("fv.scratchTitle")}</h2>
          <p className="text-sm text-muted mt-1">{t("fv.scratchLede")}</p>
        </div>
        <button type="button" className="btn btn-quiet min-h-10" onClick={onBack}>{t("fv.scratchBack")}</button>
      </div>

      <div className="fv-choice-grid">
        <button type="button" className="fv-choice-card" data-testid="scratch-choice-video" onClick={onFullVideo}>
          <div className="fv-choice-visual is-video" aria-hidden="true">
            <span className="fv-choice-play">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </div>
          <span className="fv-choice-badge">{t("fv.videoBadge")}</span>
          <span className="font-display text-lg font-bold">{t("fv.videoTitle")}</span>
          <span className="text-sm text-muted">{t("fv.videoBody")}</span>
          <span className="btn btn-primary min-h-10 mt-auto self-start" aria-hidden="true">{t("fv.videoCta")}</span>
        </button>

        <button type="button" className="fv-choice-card" data-testid="scratch-choice-blank" onClick={onBlank}>
          <div className="fv-choice-visual is-blank" aria-hidden="true">+</div>
          <span className="font-display text-lg font-bold">{t("fv.blankTitle")}</span>
          <span className="text-sm text-muted">{t("fv.blankBody")}</span>
          <span className="btn btn-quiet min-h-10 mt-auto self-start" aria-hidden="true">{t("fv.blankCta")}</span>
        </button>
      </div>
    </section>
  );
}

type UploadCompleteResponse = { id: string; processingStatus?: "processing" | "ready" | null };
type MediaListResponse = { items?: MediaItem[] } | MediaItem[];

function unpackMediaList(res: MediaListResponse): MediaItem[] {
  return Array.isArray(res) ? res : (res?.items ?? []);
}

export function FullVideoStudio({
  displays,
  initialScreenId = null,
  preview = false,
  fixtureVideos,
  onBack,
  onClose,
  onPublished,
}: {
  displays: DisplayItem[];
  initialScreenId?: string | null;
  preview?: boolean;
  fixtureVideos?: MediaItem[];
  onBack: () => void;
  onClose: () => void;
  onPublished?: () => void;
}) {
  const t = useT();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState<MediaItem[]>(fixtureVideos ?? []);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<"landscape" | "portrait">("landscape");
  const [name, setName] = useState<string>("");
  const [playlistId, setPlaylistId] = useState<string | null>(null);

  const [uploadStage, setUploadStage] = useState<"idle" | "preparing" | "uploading" | "finishing" | "converting">("idle");
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choices = useMemo(() => screenChoices(displays, playlistId, t), [displays, playlistId, t]);
  const [pickedScreens, setPickedScreens] = useState<string[]>(() =>
    initialScreenId && displays.some((d) => d.id === initialScreenId) ? [initialScreenId] : [],
  );
  const [saving, setSaving] = useState(false);
  const [savedResult, setSavedResult] = useState<{ playlistId: string; publishedMessage: string | null; publishedCount: number } | null>(null);

  const readyVideos = useMemo(() => readyLibraryVideos(library), [library]);

  // Revoke any local object URL on replacement or unmount.
  useEffect(() => {
    return () => {
      if (localBlobUrl) URL.revokeObjectURL(localBlobUrl);
    };
  }, [localBlobUrl]);

  // Load existing videos from the account's media library so the user can reuse one or avoid duplicate uploads.
  useEffect(() => {
    if (preview || fixtureVideos) return;
    let cancelled = false;
    api<MediaListResponse>("/api/media?kind=video&limit=48&offset=0&sort=newest")
      .then((res) => {
        if (!cancelled) setLibrary(unpackMediaList(res));
      })
      .catch(() => {
        // Library lookup is optional; direct upload still works.
      });
    return () => { cancelled = true; };
  }, [preview, fixtureVideos]);

  // If the uploaded video is converting (e.g., HEVC -> H.264), poll until ready.
  useEffect(() => {
    if (preview || uploadStage !== "converting" || !mediaId) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await api<MediaListResponse>("/api/media?kind=video&limit=48&offset=0&sort=newest");
        if (cancelled) return;
        const items = unpackMediaList(res);
        setLibrary(items);
        const found = items.find((item) => item.id === mediaId);
        if (!found) return;
        if (found.processingStatus === "failed") {
          setUploadStage("idle");
          setError(found.processingError || t("fv.convertFailed"));
          return;
        }
        if (isReadyMediaStatus(found.processingStatus)) {
          setUploadStage("idle");
          if (found.url) setVideoSrc(found.url);
          setOrientation(videoPreviewOrientation(found.width, found.height));
        }
      } catch {
        // Keep polling on transient network hiccups.
      }
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [preview, uploadStage, mediaId, t]);

  function applySelectedVideo(item: MediaItem, blobUrl: string | null) {
    setMediaId(item.id);
    setFileName(item.fileName);
    setVideoSrc(blobUrl || item.url || null);
    setLocalBlobUrl((prev) => {
      if (prev && prev !== blobUrl) URL.revokeObjectURL(prev);
      return blobUrl;
    });
    setOrientation(videoPreviewOrientation(item.width, item.height));
    setName((current) => current.trim() ? current : defaultVideoBoardName(item.fileName, t("fv.title")));
    setSavedResult(null);
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;
    setError(null);
    setNote(null);
    setSavedResult(null);

    const existing = sameLibraryVideo(library, file);
    if (existing && isReadyMediaStatus(existing.processingStatus)) {
      applySelectedVideo(existing, null);
      setNote(t("fv.reusedLibrary"));
      return;
    }

    const blobUrl = URL.createObjectURL(file);
    setLocalBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return blobUrl;
    });
    setVideoSrc(blobUrl);
    setFileName(file.name);
    setName((current) => current.trim() ? current : defaultVideoBoardName(file.name, t("fv.title")));

    if (preview) {
      setMediaId("preview-video");
      return;
    }

    setUploadStage("preparing");
    setUploadPercent(0);
    try {
      const prepared = await prepareVideo(file);
      setOrientation(videoPreviewOrientation(prepared.width, prepared.height));
      setUploadStage("uploading");
      const signed = await api<{ mediaId: string; signedUrl: string; token: string }>("/api/media/upload", {
        method: "POST",
        body: JSON.stringify({ fileName: file.name, sizeBytes: file.size }),
      });
      await uploadToSignedUrl(
        signed.signedUrl,
        file,
        (percent) => {
          setUploadPercent(percent);
          if (percent >= 99) setUploadStage("finishing");
        },
        file.name,
        signed.token,
      );
      setUploadStage("finishing");
      const completed = await api<UploadCompleteResponse>("/api/media/upload/complete", {
        method: "POST",
        body: JSON.stringify({
          mediaId: signed.mediaId,
          fileName: file.name,
          durationMs: prepared.durationMs,
          width: prepared.width,
          height: prepared.height,
          thumbnailBase64: await blobToBase64(prepared.thumbnail),
        }),
      });
      setMediaId(completed.id);
      if (isProcessingMediaStatus(completed.processingStatus)) {
        setUploadStage("converting");
        return;
      }
      setUploadStage("idle");
      // Refresh library list in the background.
      api<MediaListResponse>("/api/media?kind=video&limit=48&offset=0&sort=newest")
        .then((res) => setLibrary(unpackMediaList(res)))
        .catch(() => {});
    } catch (err) {
      setUploadStage("idle");
      setMediaId(null);
      setError((err as Error).message || t("fv.uploadFailed"));
    }
  }

  function handlePickLibrary(selectedId: string) {
    setError(null);
    setNote(null);
    if (!selectedId) return;
    const found = readyVideos.find((item) => item.id === selectedId);
    if (!found) return;
    applySelectedVideo(found, null);
  }

  function toggleScreen(id: string) {
    setPickedScreens((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  function resetForAnother() {
    setMediaId(null);
    setFileName("");
    setVideoSrc(null);
    setLocalBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setName("");
    setPlaylistId(null);
    setNote(null);
    setError(null);
    setSavedResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function saveAndPublish() {
    const cleanName = name.trim();
    if (!cleanName) {
      setError(t("fv.nameRequired"));
      return;
    }
    if (!mediaId || uploadStage !== "idle") return;
    setError(null);
    setSaving(true);
    try {
      const targets = screensToAssign(choices, pickedScreens);
      if (preview) {
        setSavedResult({
          playlistId: "preview-playlist",
          publishedCount: targets.length,
          publishedMessage: targets.length ? t("fv.savedPublished", { count: targets.length }) : null,
        });
        setSaving(false);
        return;
      }

      let id = playlistId;
      if (!id) {
        const created = await api<{ id: string }>("/api/playlists", {
          method: "POST",
          body: JSON.stringify({ name: cleanName }),
        });
        id = created.id;
        setPlaylistId(id);
      }

      await api(`/api/playlists/${id}`, {
        method: "PATCH",
        body: JSON.stringify(buildFullVideoPlaylistPayload(cleanName, mediaId)),
      });

      let publishedMessage: string | null = null;
      if (targets.length > 0) {
        await api("/api/displays/publish", {
          method: "POST",
          body: JSON.stringify({ playlistId: id, displayIds: targets, commit: true, replace: false }),
        });
        const targetDisplays = targets
          .map((displayId) => displays.find((item) => item.id === displayId))
          .filter((item): item is DisplayItem => Boolean(item));
        publishedMessage = publishSavedCopyForTargets(
          targetDisplays.map((item) => ({ online: item.online, connected: item.connected })),
        );
        onPublished?.();
      }

      setSavedResult({ playlistId: id, publishedCount: targets.length, publishedMessage });
    } catch (err) {
      setError((err as Error).message || t("fv.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const busyUploading = uploadStage !== "idle";
  const targets = screensToAssign(choices, pickedScreens);
  const canSave = Boolean(mediaId) && !busyUploading && !saving && Boolean(name.trim());

  const saveButtonLabel = saving
    ? t("fv.saving")
    : targets.length === 1
      ? t("fv.saveAndShowOne")
      : targets.length > 1
        ? t("fv.saveAndShow", { count: targets.length })
        : t("fv.saveOnly");

  return (
    <section className="mb-6" data-testid="full-video-studio" aria-labelledby="fv-studio-title">
      <style>{STYLES}</style>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="fv-studio-title" className="font-display text-2xl font-bold">{t("fv.title")}</h2>
          <p className="text-sm text-muted mt-1">{t("fv.lede")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-quiet min-h-10" onClick={onBack} disabled={busyUploading || saving}>
            {t("fv.backToScratch")}
          </button>
          <button type="button" className="btn btn-quiet min-h-10" onClick={onClose} disabled={busyUploading || saving}>
            {t("tpl.back")}
          </button>
        </div>
      </div>

      {savedResult ? (
        <div className="card p-6 mt-5 max-w-2xl" data-testid="full-video-saved">
          <h3 className="font-display text-xl font-bold">{t("fv.savedTitle")}</h3>
          <p className="text-sm mt-2">
            {savedResult.publishedMessage || t("fv.savedBody")}
          </p>
          <p className="text-sm text-muted mt-2">{t("fv.editLaterHint")}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/dashboard/displays" className="btn btn-primary min-h-10">{t("fv.openScreens")}</Link>
            <Link href="/dashboard/playlists" className="btn btn-quiet min-h-10">{t("fv.openPlaylists")}</Link>
            <button type="button" className="btn btn-quiet min-h-10" onClick={resetForAnother}>{t("fv.uploadAnother")}</button>
            <button type="button" className="btn btn-quiet min-h-10" onClick={onClose}>{t("fv.done")}</button>
          </div>
        </div>
      ) : (
        <div className="fv-studio-grid">
          <div className="grid gap-4">
            <div className="card p-5 grid gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold">{t("fv.stepVideo")}</h3>
                {fileName ? <span className="text-xs text-muted truncate max-w-[200px]" title={fileName}>{fileName}</span> : null}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_UPLOAD.video.accept}
                className="sr-only"
                id="fv-video-file"
                data-testid="full-video-input"
                disabled={busyUploading || saving}
                onChange={(event) => {
                  const picked = event.target.files?.[0] ?? null;
                  void handleFileChange(picked);
                }}
              />

              <label
                htmlFor="fv-video-file"
                className={`btn ${mediaId ? "btn-quiet" : "btn-primary"} min-h-11 w-full justify-center cursor-pointer`}
              >
                {mediaId ? t("fv.replaceBtn") : t("fv.uploadBtn")}
              </label>

              <p className="text-xs text-muted">
                {FILE_UPLOAD.video.acceptLabel} · {FILE_UPLOAD.video.limitLabel}
              </p>

              {readyVideos.length > 0 ? (
                <div className="grid gap-1.5 pt-2 border-t border-line">
                  <label htmlFor="fv-library-select" className="text-xs font-semibold text-muted">
                    {t("fv.libraryLabel")}
                  </label>
                  <select
                    id="fv-library-select"
                    className="field"
                    value={readyVideos.some((item) => item.id === mediaId) ? (mediaId ?? "") : ""}
                    disabled={busyUploading || saving}
                    onChange={(event) => handlePickLibrary(event.target.value)}
                  >
                    <option value="">{t("fv.libraryPlaceholder")}</option>
                    {readyVideos.map((item) => (
                      <option key={item.id} value={item.id}>{item.fileName}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              {busyUploading ? (
                <div className="grid gap-1.5" role="status" aria-live="polite">
                  <p className="text-sm font-medium">
                    {uploadStage === "preparing"
                      ? t("fv.preparing")
                      : uploadStage === "uploading"
                        ? t("fv.uploading", { percent: uploadPercent })
                        : uploadStage === "finishing"
                          ? t("fv.finishing")
                          : t("fv.converting")}
                  </p>
                  {uploadStage === "uploading" ? (
                    <div className="fv-progress-track">
                      <div className="fv-progress-bar" style={{ width: `${Math.max(5, uploadPercent)}%` }} />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {note ? <p className="text-xs text-muted">{note}</p> : null}
              {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
            </div>

            <div className="card p-5 grid gap-3">
              <label htmlFor="fv-name-input" className="font-display text-base font-bold">
                {t("fv.nameLabel")}
              </label>
              <input
                id="fv-name-input"
                type="text"
                className="field"
                maxLength={FULL_VIDEO_MAX_NAME}
                placeholder={t("fv.namePlaceholder")}
                value={name}
                disabled={saving}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="card p-5 grid gap-3">
              <div>
                <h3 className="font-display text-base font-bold">{t("fv.screensTitle")}</h3>
                <p className="text-xs text-muted mt-0.5">{t("fv.screensLede")}</p>
              </div>
              {choices.length === 0 ? (
                <p className="text-sm text-muted">{t("fv.noScreens")}</p>
              ) : (
                <ul className="grid gap-2" aria-label={t("fv.screensTitle")}>
                  {choices.map((choice) => {
                    const checked = pickedScreens.includes(choice.id);
                    return (
                      <li key={choice.id}>
                        <label className="fv-screen-row">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={checked}
                            disabled={saving}
                            onChange={() => toggleScreen(choice.id)}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold break-words">{choice.name}</span>
                            <span className="block text-xs text-muted">{choice.status}</span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}

              <button
                type="button"
                className="btn btn-primary min-h-11 w-full justify-center mt-1"
                data-testid="full-video-save"
                disabled={!canSave}
                onClick={() => { void saveAndPublish(); }}
              >
                {saveButtonLabel}
              </button>
            </div>
          </div>

          <div className="card p-5 grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold">{t("fv.previewTitle")}</h3>
              <div className="seg" role="group" aria-label={t("fv.previewTitle")}>
                <button
                  type="button"
                  aria-pressed={orientation === "landscape"}
                  onClick={() => setOrientation("landscape")}
                >
                  {t("tpl.orientationHorizontal")}
                </button>
                <button
                  type="button"
                  aria-pressed={orientation === "portrait"}
                  onClick={() => setOrientation("portrait")}
                >
                  {t("tpl.orientationVertical")}
                </button>
              </div>
            </div>

            <div className={`fv-tv-stage ${orientation === "portrait" ? "is-portrait" : "is-landscape"}`} data-testid="full-video-stage">
              {videoSrc ? (
                <video
                  key={videoSrc}
                  src={videoSrc}
                  muted
                  loop
                  playsInline
                  autoPlay
                  controls
                />
              ) : (
                <p className="text-sm text-white/70 px-6 text-center">{t("fv.previewEmpty")}</p>
              )}
            </div>

            <p className="text-xs text-muted">{t("fv.previewNote")}</p>
          </div>
        </div>
      )}
    </section>
  );
}
