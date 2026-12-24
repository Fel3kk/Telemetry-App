import { useCallback, useRef, useState } from "react";
import { AnalyzerView, type UploadedTelemetryReference } from "@/components/f1/AnalyzerView";
import { telemetryFileError } from "@/lib/telemetry-upload-validation";
import { readPngtArchive, retainPlayerOnlyPngtArchive } from "@/lib/pngt-telemetry";
import { supabase } from "@/lib/supabase";

type UploadFileState = { name: string; status: string; msg: string };
type UploadProgress = { phase: string; title: string; files: UploadFileState[] };

export function NativeTelemetryUpload({
  season,
  onSessionsUpdated,
}: {
  season: number;
  onSessionsUpdated: (reason: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [archiveFiles, setArchiveFiles] = useState<File[]>([]);
  const [batchId, setBatchId] = useState(0);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [dragging, setDragging] = useState(false);
  const supplementalUploadInProgress = useRef(false);
  const uploading = progress !== null && ["reading", "saving"].includes(progress.phase);

  const selectFiles = (selectedFiles: File[]) => {
    if (!selectedFiles.length || uploading) return;
    const summaryFiles: File[] = [];
    const validArchives: File[] = [];
    const initialFiles = selectedFiles.map((file) => {
      const message = telemetryFileError(file.name, file.size);
      if (!message) {
        if (/\.pngt$/i.test(file.name)) validArchives.push(file);
        else summaryFiles.push(file);
      }
      return {
        name: file.name,
        status: message ? "error" : "pending",
        msg: message || "Ready to upload",
      };
    });
    const allArchives = [...archiveFiles, ...validArchives];
    const selectedNames = new Set(initialFiles.map((file) => file.name));
    const retainedArchives = archiveFiles
      .filter((file) => !selectedNames.has(file.name))
      .map((file) => ({
        name: file.name,
        status: "pending",
        msg: "Waiting for matching JSON summary",
      }));
    const fileStates = [...retainedArchives, ...initialFiles];
    setFiles(summaryFiles);
    setArchiveFiles(allArchives);
    if (!summaryFiles.length && allArchives.length) {
      setProgress({
        phase: "waiting",
        title: "Select the matching JSON summary",
        files: [
          ...allArchives.map((file) => ({
            name: file.name,
            status: "pending",
            msg: "Waiting for matching JSON summary",
          })),
          ...initialFiles.filter((file) => file.status === "error"),
        ],
      });
      return;
    }

    setProgress({
      phase: summaryFiles.length ? "reading" : "failed",
      title: summaryFiles.length
        ? `Preparing ${summaryFiles.length} file${summaryFiles.length === 1 ? "" : "s"}…`
        : "No files passed validation",
      files: fileStates,
    });
    if (summaryFiles.length) setBatchId((current) => current + 1);
  };

  const handleProgress = useCallback(
    (next: UploadProgress | null) => {
      if (!next) return;
      setProgress((current) => {
        const incomingNames = new Set(next.files.map((file) => file.name));
        const archiveNames = new Set(archiveFiles.map((file) => file.name));
        const retained =
          current?.files.filter(
            (file) =>
              archiveNames.has(file.name) ||
              (file.status === "error" && !incomingNames.has(file.name)) ||
              (next.files.length === 0 && file.status === "pending"),
          ) ?? [];
        const merged = [...retained, ...next.files];
        if (supplementalUploadInProgress.current && next.phase === "done") {
          return {
            ...next,
            phase: "saving",
            title: "Saving detailed telemetry…",
            files: merged,
          };
        }
        const files =
          !supplementalUploadInProgress.current && ["done", "failed"].includes(next.phase)
            ? merged.map((file) =>
                archiveNames.has(file.name) && file.status === "pending"
                  ? { ...file, status: "error", msg: "The matching JSON session was not saved." }
                  : file,
              )
            : merged;
        return { ...next, files };
      });
    },
    [archiveFiles],
  );

  const handleSessionsUpdated = useCallback(
    async (reason: string, sessions: UploadedTelemetryReference[] = []) => {
      if (reason !== "upload" || !archiveFiles.length) {
        onSessionsUpdated(reason);
        return;
      }

      supplementalUploadInProgress.current = true;
      let failed = false;
      setProgress((current) =>
        current
          ? {
              ...current,
              phase: "saving",
              title: "Saving detailed telemetry…",
              files: current.files.map((file) =>
                archiveFiles.some((archive) => archive.name === file.name) &&
                file.status === "pending"
                  ? { ...file, status: "working", msg: "Verifying archive…" }
                  : file,
              ),
            }
          : current,
      );

      let userId: string | null = null;
      try {
        const { data: userData, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        userId = userData.user?.id ?? null;
        if (!userId) throw new Error("Sign in before saving detailed telemetry.");
      } catch (error) {
        failed = true;
        console.error("Could not identify the owner for detailed telemetry upload.", error);
        setProgress((current) =>
          current
            ? {
                ...current,
                files: current.files.map((file) =>
                  archiveFiles.some((archive) => archive.name === file.name)
                    ? {
                        ...file,
                        status: "error",
                        msg:
                          error instanceof Error
                            ? error.message
                            : "Could not verify the signed-in user.",
                      }
                    : file,
                ),
              }
            : current,
        );
      }

      if (userId) {
        for (const archiveFile of archiveFiles) {
          let objectPath: string | null = null;
          let playerObjectPath: string | null = null;
          const uploadedPaths: string[] = [];
          let metadataSaved = false;
          try {
            const bytes = new Uint8Array(await archiveFile.arrayBuffer());
            const archive = readPngtArchive(bytes);
            const playerOnlyArchive = retainPlayerOnlyPngtArchive(archive);
            const playerOnlyBuffer = new ArrayBuffer(playerOnlyArchive.byteLength);
            new Uint8Array(playerOnlyBuffer).set(playerOnlyArchive);
            const matches = sessions.filter(
              (session) => session.session_uid === archive.sessionUid && session.session_id,
            );
            if (matches.length !== 1) {
              throw new Error(
                matches.length
                  ? "More than one saved session matched this archive."
                  : "No saved JSON session matched this archive's session ID.",
              );
            }
            const session = matches[0]!;
            const { data: existingArchive, error: existingArchiveError } = await supabase
              .from("telemetry_channel_archives")
              .select("object_path,player_object_path")
              .eq("session_id", session.session_id)
              .maybeSingle();
            if (existingArchiveError) throw existingArchiveError;

            const archiveId = crypto.randomUUID();
            objectPath = `${userId}/${session.session_id}/${archiveId}.pngt`;
            const { error: storageError } = await supabase.storage
              .from("telemetry-channel-archives")
              .upload(objectPath, archiveFile, {
                contentType: "application/octet-stream",
              });
            if (storageError) throw storageError;
            uploadedPaths.push(objectPath);

            playerObjectPath = `${userId}/${session.session_id}/${archiveId}-player.pngt`;
            const { error: playerStorageError } = await supabase.storage
              .from("telemetry-channel-archives")
              .upload(playerObjectPath, new Blob([playerOnlyBuffer]), {
                contentType: "application/octet-stream",
              });
            if (playerStorageError) throw playerStorageError;
            uploadedPaths.push(playerObjectPath);

            const { error: metadataError } = await supabase
              .from("telemetry_channel_archives")
              .upsert(
                {
                  session_id: session.session_id,
                  user_id: userId,
                  session_uid: archive.sessionUid,
                  object_path: objectPath,
                  player_object_path: playerObjectPath,
                },
                { onConflict: "session_id" },
              );
            if (metadataError) throw metadataError;
            metadataSaved = true;
            const replacedPaths = [
              existingArchive?.object_path,
              existingArchive?.player_object_path,
            ].filter((path): path is string => Boolean(path));
            if (replacedPaths.length) {
              try {
                const { error: removeError } = await supabase.storage
                  .from("telemetry-channel-archives")
                  .remove(replacedPaths);
                if (removeError) {
                  console.error("Could not remove the replaced telemetry archive.", removeError);
                }
              } catch (removeError) {
                console.error("Could not remove the replaced telemetry archive.", removeError);
              }
            }

            setProgress((current) =>
              current
                ? {
                    ...current,
                    files: current.files.map((file) =>
                      file.name === archiveFile.name
                        ? { ...file, status: "ok", msg: "Player detailed channels saved" }
                        : file,
                    ),
                  }
                : current,
            );
          } catch (error) {
            failed = true;
            console.error(`Could not save detailed telemetry from ${archiveFile.name}.`, error);
            if (uploadedPaths.length && !metadataSaved) {
              try {
                const { error: cleanupError } = await supabase.storage
                  .from("telemetry-channel-archives")
                  .remove(uploadedPaths);
                if (cleanupError) {
                  console.error("Could not remove the unmatched telemetry archive.", cleanupError);
                }
              } catch (cleanupError) {
                console.error("Could not remove the unmatched telemetry archive.", cleanupError);
              }
            }
            const message = error instanceof Error ? error.message : String(error);
            setProgress((current) =>
              current
                ? {
                    ...current,
                    files: current.files.map((file) =>
                      file.name === archiveFile.name
                        ? { ...file, status: "error", msg: message }
                        : file,
                    ),
                  }
                : current,
            );
          }
        }
      }

      supplementalUploadInProgress.current = false;
      setProgress((current) =>
        current
          ? {
              ...current,
              phase: failed ? "failed" : "done",
              title: failed
                ? "Session saved, but detailed telemetry needs attention"
                : "Telemetry upload complete",
            }
          : current,
      );
      setArchiveFiles([]);
      onSessionsUpdated(failed ? "upload-with-errors" : "upload");
    },
    [archiveFiles, onSessionsUpdated],
  );

  const onInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    selectFiles(Array.from(event.currentTarget.files ?? []));
    event.currentTarget.value = "";
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    selectFiles(Array.from(event.dataTransfer.files));
  };

  const complete =
    progress?.files.filter((file) => ["ok", "warn", "error"].includes(file.status)).length ?? 0;
  const percent =
    progress?.phase === "saving"
      ? 95
      : progress?.files.length
        ? Math.round((complete / progress.files.length) * 100)
        : 0;

  return (
    <div className="space-y-4">
      <input
        ref={inputRef}
        type="file"
        accept=".json,.txt,.jsonl,.pngt"
        multiple
        disabled={uploading}
        onChange={onInputChange}
        className="sr-only"
        aria-label="Select telemetry files"
      />
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={onDrop}
        className={`rounded-xl border border-dashed p-6 text-center transition-colors sm:p-8 ${
          dragging ? "border-primary bg-primary/10" : "border-border bg-background/40"
        }`}
      >
        <p className="text-sm font-bold">Drop telemetry exports here</p>
        <p className="mt-1 text-xs text-muted-foreground">
          JSON, TXT, or JSONL summaries and matching PNGT archives. Select together or add the JSON
          after the PNGT file · up to 40 MB each · Season {season}
        </p>
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Choose files
        </button>
      </div>

      {progress && (
        <section
          className="space-y-3 rounded-lg border border-border bg-card p-4"
          aria-live="polite"
        >
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-bold">{progress.title}</h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{percent}%</span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Upload progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
          {progress.files.length > 0 && (
            <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
              {progress.files.map((file, index) => (
                <li
                  key={`${file.name}-${index}`}
                  className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded px-2 py-1 ${
                    file.status === "error"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-background/60"
                  }`}
                >
                  <span aria-hidden="true">
                    {file.status === "ok"
                      ? "✓"
                      : file.status === "error"
                        ? "✕"
                        : file.status === "working"
                          ? "…"
                          : "•"}
                  </span>
                  <span className="truncate font-medium">{file.name}</span>
                  <span className="text-right text-muted-foreground">{file.msg}</span>
                </li>
              ))}
            </ul>
          )}
          {["done", "failed"].includes(progress.phase) && (
            <button
              type="button"
              onClick={() => setProgress(null)}
              className="rounded border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent"
            >
              Dismiss
            </button>
          )}
          {progress.phase === "waiting" && (
            <button
              type="button"
              onClick={() => {
                setArchiveFiles([]);
                setProgress(null);
              }}
              className="rounded border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent"
            >
              Clear staged archives
            </button>
          )}
        </section>
      )}

      <div className="hidden" aria-hidden="true">
        <AnalyzerView
          season={season}
          view="upload"
          onSessionsUpdated={handleSessionsUpdated}
          uploadFiles={files}
          uploadBatchId={batchId}
          onUploadProgress={handleProgress}
        />
      </div>
    </div>
  );
}
