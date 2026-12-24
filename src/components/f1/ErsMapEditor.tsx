import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Copy, Download, Minus, Pencil, Plus, Trash2, Upload, X, Check, Undo2, Cloud, CloudOff, ZoomIn, ZoomOut, MousePointer2, CloudUpload, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trackMapUrl, trackMapFallbackUrl, trackSlug } from "@/lib/f1-shell";
import { getActiveCareer } from "@/lib/career";
import { decodePngtLap, readPngtArchive } from "@/lib/pngt-telemetry";
import type { Point } from "@/lib/quali-simulation";
import { resolveRacingLine, sharedRacingLine } from "@/lib/racing-lines";
import { telemetryQueryErrorMessage, weekendSessionsQuery } from "@/lib/telemetry-queries";
import { loadTrackData, saveTrackData } from "@/lib/track-cloud";
import { supabase } from "@/lib/supabase";
import { RacingLineActions } from "./RacingLineActions";
import {
  coverage,
  ersKeys,
  ersModePresentation,
  ersSegmentsFromTelemetry,
  ersTelemetrySlotId,
  isDefaultErsModeName,
  isValidSegment,
  isMapTap,
  nudge,
  pointAtProgress,
  projectOnLine,
  segmentSpan,
  sliceLine,
  throttleGradientColor,
  throttleLiftSegmentsFromTelemetry,
  type ErsColor,
  type ErsMode,
  type ErsSegment,
  type ErsTrackNote,
  type ErsSlotMeta,
  isValidTrackNote,
} from "@/lib/ers-map";

// Suggested swatches only — the user names every colour themselves.
const SWATCHES = ["#22c55e", "#06b6d4", "#3b82f6", "#a855f7", "#ef4444", "#f59e0b", "#eab308", "#f8fafc"];
const STEP = 0.0025; // 0.25 % of the lap per nudge
const SNAP = 0.06; // max tap distance from the line (map widths)

const uid = () => Math.random().toString(36).slice(2, 10);
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function loadLine(track: string): Point[] {
  return sharedRacingLine(track);
}

function loadSlots(slug: string, mode: ErsMode): ErsSlotMeta[] {
  const slots = readJson<ErsSlotMeta[]>(ersKeys.slots(slug, mode), []);
  const valid = Array.isArray(slots) ? slots.filter((s) => s && typeof s.id === "string" && typeof s.name === "string") : [];
  return valid.length ? valid : [{ id: "slot1", name: "Slot 1" }];
}

type ErsBundle = { version: 1; palette: ErsColor[]; modes: Record<ErsMode, (ErsSlotMeta & { segments: ErsSegment[]; notes: ErsTrackNote[] })[]> };
type TelemetrySourceSession = {
  id: string;
  category: string;
  session_type: string | null;
  session_date: string;
};

function isErsSourceSession(session: TelemetrySourceSession, mode: ErsMode, category?: string) {
  const label = `${session.category} ${session.session_type ?? ""}`;
  const isSprint = /sprint|shootout/i.test(label);
  if (mode === "quali") {
    return /quali|shootout/i.test(label) && (category === "Sprint" ? isSprint : !isSprint);
  }
  return /race/i.test(label) && (category === "Sprint" ? isSprint : !isSprint);
}

function recolorGeneratedModePalette(palette: ErsColor[]): ErsColor[] {
  let changed = false;
  const updated = palette.map((color) => {
    const match = color.id.match(/^telemetry-ers-mode-([0-3])$/);
    if (!match) return color;
    const modeCode = Number(match[1]);
    if (!isDefaultErsModeName(modeCode, color.name)) return color;
    changed = true;
    const presentation = ersModePresentation(modeCode);
    return { ...color, name: presentation.name, color: presentation.color };
  });
  return changed ? updated : palette;
}

function bundleFromDevice(slug: string): ErsBundle {
  const modes = {} as ErsBundle["modes"];
  for (const m of ["race", "quali"] as ErsMode[]) modes[m] = loadSlots(slug, m).map((s) => ({
    ...s,
    segments: loadSegments(slug, m, s.id),
    notes: loadNotes(slug, m, s.id),
  }));
  return { version: 1, palette: readJson<ErsColor[]>(ersKeys.palette, []), modes };
}

function writeBundleToDevice(slug: string, data: any) {
  if (!data || typeof data !== "object" || typeof data.modes !== "object") return;
  const incoming: ErsColor[] = Array.isArray(data.palette) ? data.palette.filter((c: ErsColor) => c?.id && c?.name && /^#[0-9a-f]{6}$/i.test(c.color)) : [];
  const local = readJson<ErsColor[]>(ersKeys.palette, []);
  const merged = [...(Array.isArray(local) ? local : []), ...incoming.filter((c) => !local.some?.((p) => p.id === c.id))];
  localStorage.setItem(ersKeys.palette, JSON.stringify(merged));
  for (const m of ["race", "quali"] as ErsMode[]) {
    const list = Array.isArray(data.modes[m]) ? data.modes[m] : [];
    const metas: ErsSlotMeta[] = [];
    for (const s of list) {
      if (!s || typeof s.id !== "string" || typeof s.name !== "string") continue;
      metas.push({ id: s.id, name: s.name.slice(0, 40) });
      localStorage.setItem(ersKeys.map(slug, m, s.id), JSON.stringify((Array.isArray(s.segments) ? s.segments : []).filter(isValidSegment)));
      localStorage.setItem(ersKeys.notes(slug, m, s.id), JSON.stringify((Array.isArray(s.notes) ? s.notes : []).filter(isValidTrackNote)));
    }
    if (metas.length) localStorage.setItem(ersKeys.slots(slug, m), JSON.stringify(metas));
  }
}

function loadSegments(slug: string, mode: ErsMode, slotId: string): ErsSegment[] {
  const segs = readJson<unknown[]>(ersKeys.map(slug, mode, slotId), []);
  return Array.isArray(segs) ? segs.filter(isValidSegment) : [];
}

function loadNotes(slug: string, mode: ErsMode, slotId: string): ErsTrackNote[] {
  const notes = readJson<unknown[]>(ersKeys.notes(slug, mode, slotId), []);
  return Array.isArray(notes) ? notes.filter(isValidTrackNote) : [];
}

export function ErsMapEditor({
  season,
  track,
  cat,
  initialSourceSessionId,
  initialSourceDriverIndex,
  initialSourceLapNumber,
}: {
  season: number;
  track: string;
  cat?: string;
  initialSourceSessionId?: string;
  initialSourceDriverIndex?: number;
  initialSourceLapNumber?: number;
}) {
  const slug = trackSlug(track);
  const [mode, setMode] = useState<ErsMode>("race");
  const [palette, setPalette] = useState<ErsColor[]>([]);
  const [slots, setSlots] = useState<ErsSlotMeta[]>([]);
  const [slotId, setSlotId] = useState("slot1");
  const [segments, setSegments] = useState<ErsSegment[]>([]);
  const [notes, setNotes] = useState<ErsTrackNote[]>([]);
  const [activeColor, setActiveColor] = useState("");
  const [pending, setPending] = useState<number | null>(null);
  const [selectedSeg, setSelectedSeg] = useState<string | null>(null);
  const [pendingNote, setPendingNote] = useState<number | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [line, setLine] = useState<Point[]>([]);
  const [image, setImage] = useState(trackMapUrl(track));
  const [imageFailed, setImageFailed] = useState(false);
  const [hint, setHint] = useState("");
  const [ready, setReady] = useState(false);
  const [newColor, setNewColor] = useState({ name: "", color: SWATCHES[0] });
  const [editingColor, setEditingColor] = useState<string | null>(null);
  const [slotName, setSlotName] = useState<{ mode: "new" | "rename"; value: string } | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const telemetrySourceDetailsRef = useRef<HTMLDetailsElement>(null);
  const [history, setHistory] = useState<ErsSegment[][]>([]);
  const [sync, setSync] = useState<"local" | "loading" | "saved" | "saving" | "error">("loading");
  const pushTimer = useRef<number | undefined>(undefined);
  const [cloudTick, setCloudTick] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<"paint" | "select" | "note">("paint");
  const pointerStart = useRef<Point | null>(null);
  const syncReady = useRef(false);
  const [owner, setOwner] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [sourceSessionId, setSourceSessionId] = useState(initialSourceSessionId ?? "");
  const [sourceDriverIndex, setSourceDriverIndex] = useState<number | null>(
    initialSourceDriverIndex ?? null,
  );
  const [sourceLapNumber, setSourceLapNumber] = useState(
    initialSourceLapNumber == null ? "" : String(initialSourceLapNumber),
  );

  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(({ data, error: authError }) => {
      if (!live) return;
      if (authError) {
        console.error("Could not resolve the ERS telemetry owner.", authError);
        setError("Could not verify the signed-in account for telemetry.");
      }
      setOwner(data.session?.user.id ?? null);
      setAuthReady(true);
    }).catch((authError: unknown) => {
      if (!live) return;
      console.error("Could not resolve the ERS telemetry owner.", authError);
      setError("Could not verify the signed-in account for telemetry.");
      setAuthReady(true);
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!live) return;
      setOwner(session?.user.id ?? null);
      setAuthReady(true);
    });
    return () => {
      live = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const sessionsQuery = useQuery({
    ...weekendSessionsQuery(season, track, getActiveCareer(), owner ?? ""),
    enabled: authReady && Boolean(owner),
  });
  const sourceSessions = useMemo(
    () =>
      (sessionsQuery.data ?? []).flatMap((row): TelemetrySourceSession[] => {
        if (typeof row.id !== "string" || typeof row.category !== "string") return [];
        return [
          {
            id: row.id,
            category: row.category,
            session_type: typeof row.session_type === "string" ? row.session_type : null,
            session_date:
              typeof row.session_date === "string"
                ? row.session_date
                : typeof row.created_at === "string"
                  ? row.created_at
                  : "",
          },
        ];
      }).filter((session) => isErsSourceSession(session, mode, cat)),
    [sessionsQuery.data, mode, cat],
  );
  const sourceSession = sourceSessions.find((session) => session.id === sourceSessionId);

  useEffect(() => {
    if (!sessionsQuery.isSuccess) return;
    if (!sourceSessions.some((session) => session.id === sourceSessionId)) {
      setSourceSessionId(sourceSessions.at(-1)?.id ?? "");
    }
  }, [sessionsQuery.isSuccess, sourceSessions, sourceSessionId]);

  useEffect(() => {
    if (!initialSourceSessionId) return;
    setSourceSessionId(initialSourceSessionId);
    setSourceDriverIndex(initialSourceDriverIndex ?? null);
    setSourceLapNumber(
      initialSourceLapNumber == null ? "" : String(initialSourceLapNumber),
    );
  }, [
    initialSourceSessionId,
    initialSourceDriverIndex,
    initialSourceLapNumber,
  ]);

  useEffect(() => {
    const details = telemetrySourceDetailsRef.current;
    if (details && initialSourceSessionId && initialSourceLapNumber != null) {
      details.open = true;
    }
  }, [initialSourceSessionId, initialSourceLapNumber]);

  const archiveQuery = useQuery({
    queryKey: ["ers-map-source-archive", owner, sourceSession?.id],
    enabled: authReady && Boolean(owner && sourceSession?.id),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: archiveRow, error: archiveError } = await supabase
        .from("telemetry_channel_archives")
        .select("session_uid,object_path")
        .eq("session_id", sourceSession!.id)
        .eq("user_id", owner!)
        .maybeSingle();
      if (archiveError) throw archiveError;
      if (!archiveRow) return null;

      const { data: file, error: downloadError } = await supabase.storage
        .from("telemetry-channel-archives")
        .download(archiveRow.object_path);
      if (downloadError) throw downloadError;
      if (!file) throw new Error("The telemetry archive was not returned.");

      const archive = readPngtArchive(new Uint8Array(await file.arrayBuffer()));
      if (archive.sessionUid !== String(archiveRow.session_uid)) {
        throw new Error("The telemetry archive does not match the saved session.");
      }
      if (trackSlug(archive.trackName) !== slug) {
        throw new Error("The telemetry archive is for a different track.");
      }
      return archive;
    },
  });
  const sourceArchive = archiveQuery.data ?? null;
  const sourceDriver =
    sourceArchive?.drivers.find((driver) => driver.driver_index === sourceDriverIndex) ?? null;
  const sourceLaps = sourceDriver?.laps.filter((lap) => lap.valid) ?? [];
  const fastestSourceLap = [...sourceLaps].sort((a, b) => a.lap_time_ms - b.lap_time_ms)[0];
  const sourceLap =
    sourceLaps.find((lap) => lap.lap_number === Number(sourceLapNumber)) ?? fastestSourceLap;
  const throttleMap = useMemo(() => {
    if (!sourceArchive || !sourceDriver || !sourceLap) return null;
    try {
      const telemetry = decodePngtLap(
        sourceArchive,
        sourceDriver.driver_index,
        sourceLap.lap_number,
      );
      return {
        segments: throttleLiftSegmentsFromTelemetry({
          timeSeconds: telemetry.timeSeconds,
          speedsKmph: telemetry.speed,
          throttlePercent: telemetry.throttle,
          lapTimeSeconds: sourceLap.lap_time_ms / 1000,
          trackLengthM: sourceArchive.trackLengthM,
        }),
        error: "",
      };
    } catch (telemetryError) {
      console.error("Could not create the throttle lift map from telemetry.", telemetryError);
      return {
        segments: [],
        error:
          telemetryError instanceof Error
            ? telemetryError.message
            : "Could not create a throttle lift map from this telemetry lap.",
      };
    }
  }, [sourceArchive, sourceDriver, sourceLap]);
  const sourceSlotId =
    sourceSession && sourceDriver && sourceLap
      ? ersTelemetrySlotId(
          mode,
          sourceSession.id,
          sourceDriver.driver_index,
          sourceLap.lap_number,
        )
      : "";
  const existingSourceSlot = slots.find((slot) => slot.id === sourceSlotId);

  useEffect(() => {
    if (!sourceArchive) return;
    const selectedDriver = sourceArchive.drivers.find(
      (driver) => driver.driver_index === sourceDriverIndex,
    );
    const nextDriverIndex = selectedDriver?.driver_index ?? sourceArchive.playerIndex;
    if (nextDriverIndex !== sourceDriverIndex) setSourceDriverIndex(nextDriverIndex);
    if (
      sourceLapNumber &&
      !selectedDriver?.laps.some(
        (lap) => lap.valid && lap.lap_number === Number(sourceLapNumber),
      )
    ) {
      setSourceLapNumber("");
    }
  }, [sourceArchive, sourceDriverIndex, sourceLapNumber]);

  function createFromTelemetry() {
    if (!sourceSession || !sourceDriver || !sourceLap) return;
    const savedSlot = slots.find(
      (slot) =>
        slot.id ===
        ersTelemetrySlotId(
          mode,
          sourceSession.id,
          sourceDriver.driver_index,
          sourceLap.lap_number,
        ),
    );
    if (savedSlot) {
      const nextPalette = recolorGeneratedModePalette(palette);
      if (nextPalette !== palette) savePalette(nextPalette);
      switchSlot(savedSlot.id);
      setError("");
      setHint("Opened the saved map with the contrasting mode colours; no regeneration was needed.");
      return;
    }
    if (!sourceArchive || line.length < 3) return;
    try {
      const telemetry = decodePngtLap(
        sourceArchive,
        sourceDriver.driver_index,
        sourceLap.lap_number,
      );
      const generated = ersSegmentsFromTelemetry({
        timeSeconds: telemetry.timeSeconds,
        speedsKmph: telemetry.speed,
        modes: telemetry.ersMode,
        lapTimeSeconds: sourceLap.lap_time_ms / 1000,
        trackLengthM: sourceArchive.trackLengthM,
      });

      const nextPalette = [...palette];
      const colorIds = new Map<number, string>();
      for (const modeCode of new Set(generated.map((segment) => segment.mode))) {
        const presentation = ersModePresentation(modeCode);
        const existing = nextPalette.find((color) => color.id === presentation.id);
        if (existing) {
          if (isDefaultErsModeName(modeCode, existing.name)) {
            const existingIndex = nextPalette.indexOf(existing);
            nextPalette[existingIndex] = {
              ...existing,
              name: presentation.name,
              color: presentation.color,
            };
          }
          colorIds.set(modeCode, existing.id);
          continue;
        }
        nextPalette.push(presentation);
        colorIds.set(modeCode, presentation.id);
      }

      const generatedSegments: ErsSegment[] = generated.map((segment) => ({
        id: uid(),
        colorId: colorIds.get(segment.mode)!,
        start: segment.start,
        end: segment.end,
      }));
      const nextSlot: ErsSlotMeta = {
        id: sourceSlotId,
        name: `${mode === "race" ? "Race" : "Quali"} ${sourceSession.session_date.slice(0, 10)} L${sourceLap.lap_number}`.slice(0, 40),
      };
      const nextSlots = [...slots, nextSlot];
      localStorage.setItem(ersKeys.palette, JSON.stringify(nextPalette));
      localStorage.setItem(ersKeys.slots(slug, mode), JSON.stringify(nextSlots));
      localStorage.setItem(
        ersKeys.map(slug, mode, nextSlot.id),
        JSON.stringify(generatedSegments),
      );
      localStorage.setItem(ersKeys.notes(slug, mode, nextSlot.id), JSON.stringify([]));
      localStorage.setItem(ersKeys.activeSlot(slug, mode), JSON.stringify(nextSlot.id));
      setPalette(nextPalette);
      setSlots(nextSlots);
      setSlotId(nextSlot.id);
      setActiveColor(colorIds.values().next().value ?? "");
      setSegments(generatedSegments);
      setNotes([]);
      setHistory([]);
      setSelectedSeg(null);
      setError("");
      setHint(
        "Created a new slot from recorded ERS modes. Lap position is estimated by integrating speed along this calibrated line.",
      );
      scheduleCloudPush();
    } catch (generationError) {
      console.error("Could not create an ERS map from telemetry.", generationError);
      setError(
        generationError instanceof Error
          ? generationError.message
          : "Could not create an ERS map from this telemetry lap.",
      );
    }
  }

  // Load palette + racing line on mount / track change (browser only).
  useEffect(() => {
    const p = readJson<ErsColor[]>(ersKeys.palette, []);
    const valid = Array.isArray(p) ? p.filter((c) => c && c.id && c.name && /^#[0-9a-f]{6}$/i.test(c.color)) : [];
    const updated = recolorGeneratedModePalette(valid);
    setPalette(updated);
    setActiveColor((cur) => cur || updated[0]?.id || "");
    if (updated !== valid) {
      try {
        localStorage.setItem(ersKeys.palette, JSON.stringify(updated));
      } catch {
        setError("Couldn't save updated ERS mode names on this device.");
      }
    }
    setLine(loadLine(track));
    setImage(trackMapUrl(track));
    setImageFailed(false);
    let live = true;
    syncReady.current = false;
    setZoom(1);
    setSync("loading");
    (async () => {
      try {
        const [savedLine, bundle] = await Promise.all([
          loadTrackData("racing_line", slug),
          loadTrackData("ers", slug),
        ]);
        if (!live) return;
        if (savedLine) setLine(resolveRacingLine(track, savedLine));
        if (bundle) {
          writeBundleToDevice(slug, bundle);
          const savedPalette = readJson<ErsColor[]>(ersKeys.palette, []);
          const p2 = recolorGeneratedModePalette(savedPalette);
          if (p2 !== savedPalette) {
            try {
              localStorage.setItem(ersKeys.palette, JSON.stringify(p2));
            } catch {
              setError("Couldn't save updated ERS mode names on this device.");
            }
          }
          setPalette(p2);
          setActiveColor((cur) => cur || p2[0]?.id || "");
          setCloudTick((t) => t + 1);
        }
        const { supabase } = await import("@/lib/supabase");
        const { data } = await supabase.auth.getSession();
        if (live) { syncReady.current = true; setSync(data.session ? "saved" : "local"); }
      } catch {
        if (live) setSync("error");
      }
    })();
    return () => { live = false; syncReady.current = false; window.clearTimeout(pushTimer.current); };
  }, [track, slug]);

  // Load slots for this track + mode.
  useEffect(() => {
    const s = loadSlots(slug, mode);
    const saved = readJson<string>(ersKeys.activeSlot(slug, mode), "");
    const id = s.some((x) => x.id === saved) ? saved : s[0].id;
    setSlots(s);
    setSlotId(id);
    setSegments(loadSegments(slug, mode, id));
    setNotes(loadNotes(slug, mode, id));
    setPending(null);
    setPendingNote(null);
    setEditingNoteId(null);
    setNoteDraft("");
    setActiveNoteId(null);
    setSelectedSeg(null);
    setReady(true);
    setHistory([]);
  }, [slug, mode, cloudTick]);

  function scheduleCloudPush() {
    if (!syncReady.current || sync === "local") return;
    window.clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(async () => {
      setSync("saving");
      try {
        const ok = await saveTrackData("ers", slug, bundleFromDevice(slug));
        setSync(ok ? "saved" : "local");
      } catch {
        setSync("error");
      }
    }, 800);
  }

  async function saveNow() {
    window.clearTimeout(pushTimer.current);
    setSync("saving");
    setError("");
    try {
      const ok = await saveTrackData("ers", slug, bundleFromDevice(slug));
      syncReady.current = ok;
      setSync(ok ? "saved" : "local");
      if (!ok) setError("Sign in to save your maps across devices.");
    } catch {
      setSync("error");
      setError("Account saving is unavailable. Your map remains on this device; you can retry or export it.");
    }
  }

  function persist(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      setError("");
      scheduleCloudPush();
    } catch {
      setError("Couldn't save on this device — storage may be full.");
    }
  }

  function savePalette(next: ErsColor[]) { setPalette(next); persist(ersKeys.palette, next); }
  function saveSlots(next: ErsSlotMeta[]) { setSlots(next); persist(ersKeys.slots(slug, mode), next); }
  function saveSegments(next: ErsSegment[], undoable = true) {
    if (undoable) setHistory((h) => [...h.slice(-29), segments]);
    setSegments(next);
    persist(ersKeys.map(slug, mode, slotId), next);
  }
  function saveNotes(next: ErsTrackNote[]) {
    setNotes(next);
    persist(ersKeys.notes(slug, mode, slotId), next);
  }
  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    saveSegments(prev, false);
    setSelectedSeg(null);
  }

  function switchSlot(id: string) {
    setSlotId(id);
    setSegments(loadSegments(slug, mode, id));
    setNotes(loadNotes(slug, mode, id));
    setPending(null);
    setPendingNote(null);
    setEditingNoteId(null);
    setNoteDraft("");
    setActiveNoteId(null);
    setSelectedSeg(null);
    setHistory([]);
    persist(ersKeys.activeSlot(slug, mode), id);
  }

  function submitSlotName() {
    if (!slotName) return;
    const name = slotName.value.trim().slice(0, 40);
    if (!name) return setSlotName(null);
    if (slotName.mode === "rename") {
      saveSlots(slots.map((s) => (s.id === slotId ? { ...s, name } : s)));
    } else {
      const id = uid();
      const next = [...slots, { id, name }];
      saveSlots(next);
      persist(ersKeys.map(slug, mode, id), []);
      switchSlot(id);
    }
    setSlotName(null);
  }

  function duplicateSlot() {
    const id = uid();
    const name = `${slots.find((s) => s.id === slotId)?.name ?? "Slot"} copy`.slice(0, 40);
    const copy = segments.map((s) => ({ ...s, id: uid() }));
    const noteCopy = notes.map((note) => ({ ...note, id: uid() }));
    saveSlots([...slots, { id, name }]);
    persist(ersKeys.map(slug, mode, id), copy);
    persist(ersKeys.notes(slug, mode, id), noteCopy);
    switchSlot(id);
  }

  function deleteSlot() {
    if (slots.length <= 1) return;
    const name = slots.find((s) => s.id === slotId)?.name;
    if (!window.confirm(`Delete "${name}"? Its painted sections and notes will be lost.`)) return;
    try {
      localStorage.removeItem(ersKeys.map(slug, mode, slotId));
      localStorage.removeItem(ersKeys.notes(slug, mode, slotId));
    } catch {}
    const next = slots.filter((s) => s.id !== slotId);
    saveSlots(next);
    switchSlot(next[0].id);
  }

  function addColor() {
    const name = newColor.name.trim().slice(0, 30);
    if (!name) return;
    const c = { id: uid(), name, color: newColor.color };
    savePalette([...palette, c]);
    setActiveColor(c.id);
    setNewColor({ name: "", color: SWATCHES[(palette.length + 1) % SWATCHES.length] });
  }

  function removeColor(id: string) {
    const c = palette.find((x) => x.id === id);
    const used = segments.some((s) => s.colorId === id);
    if (used && !window.confirm(`"${c?.name}" is painted on this map. Remove it and its sections here?`)) return;
    savePalette(palette.filter((x) => x.id !== id));
    if (used) saveSegments(segments.filter((s) => s.colorId !== id));
    if (activeColor === id) setActiveColor(palette.find((x) => x.id !== id)?.id ?? "");
  }

  function onMapTap(e: React.PointerEvent<SVGSVGElement>) {
    const start = pointerStart.current;
    pointerStart.current = null;
    if (!start || !isMapTap(start, { x: e.clientX, y: e.clientY })) return;
    if (line.length < 3) return;
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    const p = { x: local.x / 1080, y: local.y / 608 };
    const hit = projectOnLine(line, p);
    if (hit.distance > SNAP) { setHint("Tap closer to the racing line."); return; }
    if (tool === "select") {
      const found = [...segments].reverse().find((s) => segmentSpan(s.start, hit.progress) <= segmentSpan(s.start, s.end));
      setSelectedSeg(found?.id ?? null);
      return;
    }
    if (tool === "note") {
      setPendingNote(hit.progress);
      setEditingNoteId(null);
      setNoteDraft("");
      setActiveNoteId(null);
      setHint("Add a note for this point on the track.");
      return;
    }
    if (!activeColor) { setHint("Add a colour first, then tap the track."); return; }
    setHint("");
    if (pending === null) { setPending(hit.progress); setSelectedSeg(null); return; }
    if (segmentSpan(pending, hit.progress) < 0.002) { setPending(null); return; }
    const seg = { id: uid(), colorId: activeColor, start: pending, end: hit.progress };
    saveSegments([...segments, seg]);
    setSelectedSeg(seg.id);
    setPending(null);
  }

  function updateSeg(id: string, patch: Partial<ErsSegment>) {
    saveSegments(segments.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function submitNote(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = noteDraft.trim().slice(0, 240);
    if (!text) {
      setHint("Enter a note before saving.");
      return;
    }
    if (editingNoteId) {
      saveNotes(notes.map((note) => note.id === editingNoteId ? { ...note, text } : note));
      setActiveNoteId(editingNoteId);
    } else if (pendingNote !== null) {
      const note = { id: uid(), progress: pendingNote, text };
      saveNotes([...notes, note]);
      setActiveNoteId(note.id);
    }
    setPendingNote(null);
    setEditingNoteId(null);
    setNoteDraft("");
    setHint("");
  }

  function cancelNoteEdit() {
    setPendingNote(null);
    setEditingNoteId(null);
    setNoteDraft("");
    setHint("");
  }

  function deleteNote(id: string) {
    saveNotes(notes.filter((note) => note.id !== id));
    if (activeNoteId === id) setActiveNoteId(null);
    if (editingNoteId === id) cancelNoteEdit();
  }

  function exportMaps() {
    const modes: Record<string, unknown> = {};
    for (const m of ["race", "quali"] as ErsMode[]) {
      modes[m] = loadSlots(slug, m).map((s) => ({
        ...s,
        segments: loadSegments(slug, m, s.id),
        notes: loadNotes(slug, m, s.id),
      }));
    }
    const blob = new Blob([JSON.stringify({ version: 1, track: slug, palette, modes }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ers-map-${slug}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importMaps(file: File) {
    try {
      const data = JSON.parse(await file.text());
      if (!data || data.version !== 1 || typeof data.modes !== "object") throw new Error("bad");
      const incoming: ErsColor[] = Array.isArray(data.palette) ? data.palette.filter((c: ErsColor) => c?.id && c?.name && /^#[0-9a-f]{6}$/i.test(c.color)) : [];
      const merged = [...palette, ...incoming.filter((c) => !palette.some((p) => p.id === c.id))];
      savePalette(merged);
      for (const m of ["race", "quali"] as ErsMode[]) {
        const list = Array.isArray(data.modes[m]) ? data.modes[m] : [];
        if (!list.length) continue;
        const metas: ErsSlotMeta[] = [];
        for (const s of list) {
          if (!s || typeof s.id !== "string" || typeof s.name !== "string") continue;
          metas.push({ id: s.id, name: s.name.slice(0, 40) });
          persist(ersKeys.map(slug, m, s.id), (Array.isArray(s.segments) ? s.segments : []).filter(isValidSegment));
          persist(ersKeys.notes(slug, m, s.id), (Array.isArray(s.notes) ? s.notes : []).filter(isValidTrackNote));
        }
        if (metas.length) persist(ersKeys.slots(slug, m), metas);
      }
      const s = loadSlots(slug, mode);
      setSlots(s);
      switchSlot(s[0].id);
      setError("");
    } catch {
      setError("That file isn't an ERS map export.");
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|SELECT|TEXTAREA/.test(t.tagName)) return;
      if (e.key === "Escape") { setPending(null); setSelectedSeg(null); cancelNoteEdit(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const colorOf = (id: string) => palette.find((c) => c.id === id);
  const newestFirst = useMemo(() => [...segments].reverse(), [segments]);
  const cover = useMemo(() => coverage(segments), [segments]);
  const toSvg = (pts: Point[]) => pts.map((p) => `${p.x * 1080},${p.y * 608}`).join(" ");
  const hasLine = line.length >= 3;
  const activeSlotName = slots.find((s) => s.id === slotId)?.name ?? "";
  const activeNote = notes.find((note) => note.id === activeNoteId);

  return (
    <section className="ers-editor w-full min-w-0" aria-label="ERS map editor">
      <div className="mb-4 grid min-w-0 grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:justify-between">
        <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Map type">
          {(["race", "quali"] as ErsMode[]).map((m) => (
            <Button key={m} size="sm" variant={mode === m ? "default" : "ghost"} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "race" ? "Race" : "Qualifying"}
            </Button>
          ))}
        </div>
        <span className="flex min-w-0 flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${sync === "error" ? "border-destructive/50 text-destructive" : sync === "local" ? "border-border" : "border-primary/40 text-foreground"}`} role="status">
            {sync === "local" || sync === "error" ? <CloudOff className="h-3.5 w-3.5" /> : <Cloud className="h-3.5 w-3.5" />}
            {sync === "loading" ? "Loading your maps…" : sync === "saving" ? "Saving…" : sync === "saved" ? "Synced to your account" : sync === "error" ? "Sync failed — saved on this device" : "This device only — sign in to sync"}
          </span>
          <Button variant="outline" size="sm" disabled={sync === "loading" || sync === "saving"} onClick={saveNow}><CloudUpload />{sync === "error" ? "Retry saving" : "Save now"}</Button>
          <Link to="/season/$season/track/$track/$view" params={{ season: String(season), track, view: "quali-simulation" }} search={{ cat }} className="font-semibold text-primary underline-offset-2 hover:underline">Racing line</Link>
        </span>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:items-start">
        <div className="min-w-0">
          <div className="sticky top-16 z-20 mb-2 flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/95 p-1.5 shadow-sm backdrop-blur" aria-label="Map tools">
            <Button variant={tool === "paint" ? "default" : "ghost"} size="sm" aria-pressed={tool === "paint"} onClick={() => { setTool("paint"); setPending(null); cancelNoteEdit(); }}><Pencil />Paint</Button>
            <Button variant={tool === "select" ? "default" : "ghost"} size="sm" aria-pressed={tool === "select"} onClick={() => { setTool("select"); setPending(null); cancelNoteEdit(); }}><MousePointer2 />Select</Button>
            <Button variant={tool === "note" ? "default" : "ghost"} size="sm" aria-pressed={tool === "note"} title="Place a note on the circuit" onClick={() => { setTool("note"); setPending(null); cancelNoteEdit(); }}><StickyNote />Note</Button>
            <Button variant="ghost" size="icon" disabled={!history.length} onClick={undo} aria-label="Undo" title="Undo"><Undo2 /></Button>
            <Button variant="ghost" size="icon" disabled={zoom === 1} onClick={() => setZoom((z) => z - 1)} aria-label="Zoom out" title="Zoom out"><ZoomOut /></Button>
            <Button variant="ghost" size="icon" disabled={zoom === 3} onClick={() => setZoom((z) => z + 1)} aria-label="Zoom in" title="Zoom in"><ZoomIn /></Button>
            <span className="text-xs tabular-nums text-muted-foreground">{zoom}×</span>
            {pending !== null && <Button variant="ghost" size="icon" onClick={() => setPending(null)} aria-label="Cancel section" title="Cancel section"><X /></Button>}
          </div>
          {palette.length > 0 && <div className="mb-2 flex gap-2 overflow-x-auto pb-1" aria-label="Paint colour">{palette.map((c) => <Button key={c.id} size="sm" variant={activeColor === c.id ? "secondary" : "outline"} aria-pressed={activeColor === c.id} className="max-w-48 shrink-0" onClick={() => setActiveColor(c.id)}><span className="h-4 w-4 shrink-0 rounded-full" style={{ background: c.color }} /><span className="truncate">{c.name}</span></Button>)}</div>}
          <div className="mx-auto max-h-[65svh] w-full max-w-[115.46svh] overflow-auto overscroll-contain rounded-lg border border-border bg-card" aria-label="Zoomable circuit">
          <div className={`relative aspect-[1080/608] ${zoom === 3 ? "w-[300%]" : zoom === 2 ? "w-[200%]" : "w-full"}`}>
            {!imageFailed && (
              <img src={image} alt={`${track} circuit`} className="absolute inset-0 h-full w-full object-fill opacity-60" onError={() => {
                if (image !== trackMapFallbackUrl(track)) setImage(trackMapFallbackUrl(track)); else setImageFailed(true);
              }} />
            )}
            {hasLine ? (
              <svg viewBox="0 0 1080 608" preserveAspectRatio="none" className="absolute inset-0 h-full w-full cursor-crosshair touch-pan-x touch-pan-y" role="group" aria-label="ERS track map — choose a tool, then tap the racing line" onPointerDown={(e) => { if (e.isPrimary) pointerStart.current = { x: e.clientX, y: e.clientY }; }} onPointerUp={onMapTap} onPointerCancel={() => { pointerStart.current = null; }}>
                <polyline points={toSvg([...line, line[0]])} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="18" strokeLinejoin="round" className="text-foreground" />
                <polyline points={toSvg([...line, line[0]])} fill="none" stroke="currentColor" strokeOpacity="0.75" strokeWidth="5" strokeLinejoin="round" strokeDasharray="2 10" strokeLinecap="round" className="text-foreground" />
                {/* Saved order is paint order, so later strokes stay visible over earlier ones. */}
                {segments.map((s) => {
                  const c = colorOf(s.colorId);
                  if (!c) return null;
                  const sel = s.id === selectedSeg;
                  return (
                    <g key={s.id} className="cursor-pointer">
                      <polyline points={toSvg(sliceLine(line, s.start, s.end))} fill="none" stroke={c.color}
                        strokeWidth={sel ? 26 : 20} strokeOpacity="0.18" strokeLinecap="round" strokeLinejoin="round" />
                      <polyline points={toSvg(sliceLine(line, s.start, s.end))} fill="none" stroke={c.color}
                        strokeWidth={sel ? 13 : 9} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={selectedSeg && !sel ? 0.6 : 1} />
                    </g>
                  );
                })}
                {(() => { const p = pointAtProgress(line, 0); return <g transform={`translate(${p.x * 1080} ${p.y * 608})`}><rect x="-4" y="-14" width="8" height="28" rx="2" fill="currentColor" className="text-foreground" /></g>; })()}
                {selectedSeg && (() => {
                  const s = segments.find((x) => x.id === selectedSeg);
                  if (!s) return null;
                  return [s.start, s.end].map((v, i) => { const p = pointAtProgress(line, v); return <circle key={i} cx={p.x * 1080} cy={p.y * 608} r="9" fill="var(--background)" stroke="currentColor" strokeWidth="4" className="text-foreground" />; });
                })()}
                {pending !== null && (() => { const p = pointAtProgress(line, pending); return <circle cx={p.x * 1080} cy={p.y * 608} r="11" fill={colorOf(activeColor)?.color ?? "currentColor"} stroke="var(--background)" strokeWidth="4" />; })()}
                {pendingNote !== null && (() => { const p = pointAtProgress(line, pendingNote); return <g transform={`translate(${p.x * 1080} ${p.y * 608})`} aria-hidden="true"><circle r="13" fill="#facc15" stroke="var(--background)" strokeWidth="4" /><path d="M-4 0h8M0-4v8" stroke="#1c1917" strokeWidth="2" /></g>; })()}
                {notes.map((note) => {
                  const p = pointAtProgress(line, note.progress);
                  const active = note.id === activeNoteId;
                  const x = p.x * 1080;
                  const y = p.y * 608;
                  const noteBoxX = x > 800 ? -276 : 16;
                  const noteBoxY = y < 160 ? 14 : -152;
                  return (
                    <g key={note.id} transform={`translate(${x} ${y})`}
                      className="cursor-pointer" role="button" tabIndex={0} aria-label={`Track note: ${note.text}`}
                      onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}
                      onPointerEnter={() => setActiveNoteId(note.id)} onPointerLeave={() => setActiveNoteId((id) => id === note.id ? null : id)}
                      onFocus={() => setActiveNoteId(note.id)} onBlur={() => setActiveNoteId((id) => id === note.id ? null : id)}
                      onClick={(e) => { e.stopPropagation(); setActiveNoteId(note.id); }}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setActiveNoteId(note.id); } }}>
                      <circle r={active ? 14 : 11} fill="#facc15" stroke="var(--background)" strokeWidth="4" />
                      <path d="M-5-4h10M-5 0h10M-5 4h6" stroke="#1c1917" strokeWidth="2" strokeLinecap="round" />
                      {active && (
                        <foreignObject x={noteBoxX} y={noteBoxY} width="260" height="140">
                          <div className="w-[260px] rounded-md border border-amber-400/70 bg-background/95 p-2 text-left text-xs text-foreground shadow-lg backdrop-blur">
                                                        <p className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words">{note.text}</p>
                          </div>
                        </foreignObject>
                      )}
                    </g>
                  );
                })}
              </svg>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/70 p-4 text-center">
                <p className="text-sm text-muted-foreground">This track needs a racing line before you can paint it.</p>
                <Button asChild variant="outline" size="sm">
                  <Link to="/season/$season/track/$track/$view" params={{ season: String(season), track, view: "quali-simulation" }} search={{ cat }}>
                    <Pencil /> Set racing line
                  </Link>
                </Button>
              </div>
            )}
          </div>
          </div>
          <p className="mt-2 min-h-5 text-sm text-muted-foreground" role="status">
            {hint || (pending !== null ? `Start: ${pct(pending)}` : pendingNote !== null ? `Note location: ${pct(pendingNote)}` : selectedSeg ? "Section selected" : "")}
          </p>
          {activeNote && <div className="mb-2 rounded-md border border-amber-400/50 bg-amber-300/10 px-3 py-2 text-sm" role="status">{activeNote.text}</div>}
          {(pendingNote !== null || editingNoteId !== null) && (
            <form className="mb-3 flex flex-col gap-2 rounded-md border border-border p-3" onSubmit={submitNote}>
              <label htmlFor="ers-track-note" className="text-sm font-semibold">{editingNoteId ? "Edit track note" : `Add track note at ${pct(pendingNote ?? 0)}`}</label>
              <textarea id="ers-track-note" autoFocus maxLength={240} rows={3} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Add a braking reference, setup reminder, or other note." className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm" />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={cancelNoteEdit}>Cancel</Button>
                <Button type="submit" size="sm" disabled={!noteDraft.trim()}><Check />Save note</Button>
              </div>
            </form>
          )}

          {segments.length > 0 && (
            <div className="mt-2">
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                {palette.filter((c) => cover[c.id]).map((c) => <div key={c.id} style={{ width: `${cover[c.id] * 100}%`, background: c.color }} />)}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {palette.filter((c) => cover[c.id]).map((c) => (
                  <span key={c.id} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color }} />{c.name}: <b className="tabular-nums">{pct(cover[c.id])}</b></span>
                ))}
                {cover[""] > 0.0005 && <span className="text-muted-foreground">None: {pct(cover[""])}</span>}
              </div>
            </div>
          )}

          <figure className="mt-6 space-y-2 border-t border-border pt-4" aria-label="Throttle lift map">
            <figcaption>
              <h2 className="text-sm font-semibold">Throttle lift map</h2>
              <p className="text-xs text-muted-foreground">
                Derived from the selected telemetry lap and aligned by speed to the calibrated racing line.
              </p>
            </figcaption>
            {line.length < 3 ? (
              <p className="text-sm text-muted-foreground">Calibrate a racing line to display throttle inputs on the track.</p>
            ) : throttleMap?.error ? (
              <p className="text-sm text-destructive" role="alert">{throttleMap.error}</p>
            ) : !throttleMap ? (
              <p className="text-sm text-muted-foreground">Choose a saved telemetry lap under “Create from telemetry” to display lifting.</p>
            ) : (
              <>
                <div className="relative aspect-[1080/608] overflow-hidden rounded-lg border border-border bg-card">
                  {!imageFailed && <img src={image} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-fill opacity-40" />}
                  <svg viewBox="0 0 1080 608" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" role="img" aria-label={`Throttle lift map for lap ${sourceLap?.lap_number ?? ""}`}>
                    <polyline points={toSvg([...line, line[0]])} fill="none" stroke="currentColor" strokeOpacity="0.65" strokeWidth="5" strokeDasharray="2 10" strokeLinecap="round" className="text-foreground" />
                    {throttleMap.segments.map((segment, index) => (
                      <polyline
                        key={`${segment.throttlePercent}-${segment.start}-${index}`}
                        points={toSvg(sliceLine(line, segment.start, segment.end))}
                        fill="none"
                        stroke={throttleGradientColor(segment.throttlePercent)}
                        strokeWidth="12"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}
                  </svg>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label="Throttle gradient legend">
                  <span>99%</span>
                  <span className="h-3 w-36 rounded-full" style={{ background: "linear-gradient(to right, #ff1744, #ffe600, #00e5ff)" }} aria-hidden="true" />
                  <span>0%</span>
                  <span className="text-muted-foreground">Half lift is around 50%; lower throttle indicates more lift.</span>
                </div>
              </>
            )}
          </figure>
        </div>

        <aside className="flex min-w-0 flex-col gap-4 border-t border-border pt-4 lg:border-t-0 lg:border-l lg:pl-4 lg:pt-0" aria-label="ERS map controls">
          <details className="order-last border-t border-border pt-3"><summary className="cursor-pointer py-2 text-sm font-semibold">Racing line tools</summary><RacingLineActions
            track={track}
            mapUrl={image}
            line={line}
            onDraft={(points) => { setLine(points); setPending(null); setSelectedSeg(null); setHint("AI draft ready. Review the route and start/finish position before exporting."); }}
          /></details>

          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer py-2 text-sm font-semibold">Track notes ({notes.length})</summary>
            <div className="pt-1">
              {notes.length === 0 && <p className="text-sm text-muted-foreground">Choose Note, then tap a point on the racing line to add a reminder.</p>}
              <ul className="flex flex-col gap-1.5">
                {[...notes].sort((a, b) => a.progress - b.progress).map((note) => (
                  <li key={note.id} className={`rounded-md border p-2 ${note.id === activeNoteId ? "border-amber-400/60 bg-amber-300/10" : "border-border"}`}
                    onMouseEnter={() => setActiveNoteId(note.id)} onMouseLeave={() => setActiveNoteId((id) => id === note.id ? null : id)}
                    onFocus={() => setActiveNoteId(note.id)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setActiveNoteId((id) => id === note.id ? null : id); }}>
                    <div className="flex items-start gap-2">
                      <button type="button" className="min-w-0 flex-1 text-left" aria-label={`Show note at ${pct(note.progress)}: ${note.text}`}
                        onClick={() => setActiveNoteId(note.id)}>
                        <span className="block font-mono text-xs text-muted-foreground">{pct(note.progress)} of lap</span>
                        <span className="block whitespace-pre-wrap text-sm">{note.text}</span>
                      </button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Edit track note" onClick={() => {
                        setPendingNote(null);
                        setEditingNoteId(note.id);
                        setNoteDraft(note.text);
                      }}><Pencil /></Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Delete track note" onClick={() => deleteNote(note.id)}><Trash2 /></Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </details>

          <details ref={telemetrySourceDetailsRef} className="border-t border-border pt-3">
            <summary className="cursor-pointer py-2 text-sm font-semibold">
              Create from telemetry
            </summary>
            <div className="space-y-2 pt-1">
              <p className="text-xs text-muted-foreground">
                Use a saved {mode === "race" ? "race" : "qualifying"} PNGT lap to paint ERS mode
                codes on this calibrated line. Position is estimated from speed and distance; the
                archive does not record car coordinates.
              </p>
              {!authReady ? (
                <p className="text-sm text-muted-foreground">Checking your account…</p>
              ) : !owner ? (
                <p className="text-sm text-muted-foreground">
                  Sign in to use your saved telemetry archives.
                </p>
              ) : sessionsQuery.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading saved sessions…</p>
              ) : sessionsQuery.error ? (
                <p className="text-sm text-destructive" role="alert">
                  Could not load sessions: {telemetryQueryErrorMessage(sessionsQuery.error)}
                </p>
              ) : sourceSessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No matching {mode === "race" ? "race" : "qualifying"} sessions for this track.
                </p>
              ) : (
                <>
                  <label className="block text-xs font-medium">
                    Source session
                    <select
                      aria-label="Telemetry source session"
                      value={sourceSessionId}
                      onChange={(event) => {
                        setSourceSessionId(event.target.value);
                        setSourceDriverIndex(null);
                        setSourceLapNumber("");
                      }}
                      className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                    >
                      {sourceSessions.map((session) => (
                        <option key={session.id} value={session.id}>
                          {session.session_date
                            ? `${session.session_date.slice(0, 10)} · `
                            : ""}
                          {session.session_type || session.category}
                        </option>
                      ))}
                    </select>
                  </label>
                  {archiveQuery.isLoading ? (
                    <p className="text-sm text-muted-foreground">Loading telemetry archive…</p>
                  ) : archiveQuery.error ? (
                    <p className="text-sm text-destructive" role="alert">
                      Could not load archive: {telemetryQueryErrorMessage(archiveQuery.error)}
                    </p>
                  ) : !sourceArchive ? (
                    <p className="text-sm text-muted-foreground">
                      No PNGT archive is attached to this session. Upload the session summary
                      together with its matching PNGT file first.
                    </p>
                  ) : (
                    <>
                      <label className="block text-xs font-medium">
                        Driver
                        <select
                          aria-label="Telemetry driver"
                          value={sourceDriverIndex ?? ""}
                          onChange={(event) => {
                            setSourceDriverIndex(Number(event.target.value));
                            setSourceLapNumber("");
                          }}
                          className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                        >
                          {sourceArchive.drivers.map((driver) => (
                            <option key={driver.driver_index} value={driver.driver_index}>
                              {driver.name}
                              {driver.driver_index === sourceArchive.playerIndex
                                ? " (player)"
                                : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs font-medium">
                        Choose a valid lap
                        <select
                          aria-label="Telemetry lap"
                          value={sourceLap?.lap_number ?? ""}
                          onChange={(event) => setSourceLapNumber(event.target.value)}
                          disabled={!sourceLaps.length}
                          className="mt-1 h-10 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
                        >
                          {sourceLaps.map((lap) => (
                            <option key={lap.lap_number} value={lap.lap_number}>
                              Lap {lap.lap_number} · {(lap.lap_time_ms / 1000).toFixed(3)}s
                            </option>
                          ))}
                        </select>
                      </label>
                      {!sourceLaps.length && (
                        <p className="text-sm text-muted-foreground">
                          This driver has no valid laps in the archive.
                        </p>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        disabled={
                          !sourceLap ||
                          (!existingSourceSlot && line.length < 3) ||
                          sync === "loading" ||
                          sync === "saving"
                        }
                        onClick={createFromTelemetry}
                      >
                        {existingSourceSlot
                          ? "Open saved map"
                          : `Create ${mode === "race" ? "race" : "qualifying"} map`}
                      </Button>
                      {line.length < 3 && !existingSourceSlot && (
                        <p className="text-sm text-muted-foreground">
                          Calibrate a racing line for this track before generating a map.
                        </p>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </details>

          {/* Save slots */}
          <div>
            <div className="mb-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">Save slot</div>
            {slotName ? (
              <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); submitSlotName(); }}>
                <Input autoFocus value={slotName.value} maxLength={40} placeholder="Slot name" onChange={(e) => setSlotName({ ...slotName, value: e.target.value })} />
                <Button type="submit" size="icon" aria-label="Save slot name"><Check /></Button>
                <Button type="button" variant="ghost" size="icon" aria-label="Cancel" onClick={() => setSlotName(null)}><X /></Button>
              </form>
            ) : (
              <div className="grid grid-cols-4 gap-1">
                <select aria-label="Save slot" value={slotId} onChange={(e) => switchSlot(e.target.value)} disabled={!ready}
                  className="col-span-4 h-11 min-w-0 rounded-md border border-input bg-background px-2 text-base">
                  {slots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <Button variant="ghost" size="icon" title="New slot" aria-label="New slot" onClick={() => setSlotName({ mode: "new", value: `Slot ${slots.length + 1}` })}><Plus /></Button>
                <Button variant="ghost" size="icon" title="Rename slot" aria-label="Rename slot" onClick={() => setSlotName({ mode: "rename", value: activeSlotName })}><Pencil /></Button>
                <Button variant="ghost" size="icon" title="Duplicate slot" aria-label="Duplicate slot" onClick={duplicateSlot}><Copy /></Button>
                <Button variant="ghost" size="icon" title="Delete slot" aria-label="Delete slot" disabled={slots.length <= 1} onClick={deleteSlot}><Trash2 /></Button>
              </div>
            )}
          </div>

          {/* Palette */}
          <div>
            <div className="mb-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">Colours</div>
            {palette.length === 0 && <p className="mb-2 text-sm text-muted-foreground">Add your first colour and name it, e.g. green = Boost.</p>}
            <div className="flex flex-col gap-1">
              {palette.map((c) => (
                <div key={c.id} className={`flex items-center gap-2 rounded-md border px-2 py-1 ${activeColor === c.id ? "border-primary bg-primary/10" : "border-transparent"}`}>
                  {editingColor === c.id ? (
                    <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      const name = String(f.get("name") || "").trim().slice(0, 30);
                      const color = String(f.get("color") || c.color);
                      if (name) savePalette(palette.map((x) => (x.id === c.id ? { ...x, name, color } : x)));
                      setEditingColor(null);
                    }}>
                      <input type="color" name="color" defaultValue={c.color} aria-label="Colour" className="h-7 w-8 shrink-0 cursor-pointer rounded border border-input bg-transparent" />
                      <Input name="name" autoFocus defaultValue={c.name} maxLength={30} className="h-8" />
                      <Button type="submit" size="icon" variant="ghost" aria-label="Save colour"><Check /></Button>
                    </form>
                  ) : (
                    <>
                      <Button variant="ghost" className="flex min-w-0 flex-1 justify-start gap-2 px-0 text-left" aria-pressed={activeColor === c.id} onClick={() => setActiveColor(c.id)}>
                        <span className="h-4 w-4 shrink-0 rounded-full border border-border" style={{ background: c.color }} />
                        <span className="truncate text-sm font-semibold">{c.name}</span>
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Edit ${c.name}`} onClick={() => setEditingColor(c.id)}><Pencil /></Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove ${c.name}`} onClick={() => removeColor(c.id)}><Trash2 /></Button>
                    </>
                  )}
                </div>
              ))}
            </div>
            <form className="mt-2 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); addColor(); }}>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Colour choices">
                {SWATCHES.map((s) => (
                  <Button key={s} type="button" variant="ghost" size="icon" aria-label={`Use ${s}`} aria-pressed={newColor.color === s} onClick={() => setNewColor({ ...newColor, color: s })}
                    className={newColor.color === s ? "border border-foreground" : "border border-transparent"}><span className="h-6 w-6 rounded-full" style={{ background: s }} /></Button>
                ))}
                <input type="color" aria-label="Custom colour" value={newColor.color} onChange={(e) => setNewColor({ ...newColor, color: e.target.value })} className="h-6 w-8 cursor-pointer rounded border border-input bg-transparent" />
              </div>
              <div className="flex items-center gap-1">
                <Input value={newColor.name} maxLength={30} placeholder="Name, e.g. Boost ERS" onChange={(e) => setNewColor({ ...newColor, name: e.target.value })} />
                <Button type="submit" variant="outline" disabled={!newColor.name.trim()}><Plus />Add</Button>
              </div>
            </form>
          </div>

          {/* Segments */}
          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer py-2 text-sm font-semibold">Sections</summary>
            <div className="pt-1">
              {segments.length > 0 && (
                <div className="mb-1.5 flex justify-end">
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => { if (window.confirm("Clear every section in this slot?")) { saveSegments([]); setSelectedSeg(null); } }}>Clear all</Button>
                </div>
              )}
              {segments.length === 0 && <p className="text-sm text-muted-foreground">No sections painted yet.</p>}
              <ul className="flex flex-col gap-1.5">
                {newestFirst.map((s) => {
                  const c = colorOf(s.colorId);
                  const sel = s.id === selectedSeg;
                  return (
                    <li key={s.id} className={`rounded-md border p-2 ${sel ? "border-primary bg-primary/5" : "border-border"}`}>
                      <div className="flex items-center gap-2">
                        <Button variant="ghost" className="h-auto min-w-0 flex-1 justify-start gap-2 px-0 text-left" onClick={() => setSelectedSeg(sel ? null : s.id)} aria-expanded={sel}>
                          <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: c?.color }} aria-hidden="true" />
                          <span className="min-w-0"><span className="block truncate text-sm font-semibold">{c?.name ?? "Removed colour"}</span><span className="block font-mono text-xs tabular-nums text-muted-foreground">{pct(s.start)} → {pct(s.end)} · {pct(segmentSpan(s.start, s.end))}</span></span>
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Delete section" onClick={() => { saveSegments(segments.filter((x) => x.id !== s.id)); if (sel) setSelectedSeg(null); }}><Trash2 /></Button>
                      </div>
                      {sel && (
                        <div className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-1">
                          {(["start", "end"] as const).map((edge) => (
                            <div key={edge} className="flex items-center justify-between gap-1">
                              <span className="w-10 text-muted-foreground">{edge === "start" ? "Start" : "End"}</span>
                              <Button variant="outline" size="icon" className="h-7 w-7" aria-label={`Move ${edge} back`} onClick={() => updateSeg(s.id, { [edge]: nudge(s[edge], -STEP) })}><Minus /></Button>
                              <span className="w-14 text-center font-mono tabular-nums">{pct(s[edge])}</span>
                              <Button variant="outline" size="icon" className="h-7 w-7" aria-label={`Move ${edge} forward`} onClick={() => updateSeg(s.id, { [edge]: nudge(s[edge], STEP) })}><Plus /></Button>
                            </div>
                          ))}
                          {palette.length > 1 && (
                            <select aria-label="Section colour" value={s.colorId} onChange={(e) => updateSeg(s.id, { colorId: e.target.value })}
                              className="h-8 rounded-md border border-input bg-background px-2 text-sm sm:col-span-2 lg:col-span-1">
                              {palette.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </details>

          <div className="flex gap-2 border-t border-border pt-3">
            <Button variant="outline" size="sm" className="flex-1" onClick={exportMaps}><Download />Export</Button>
            <Button variant="outline" size="sm" className="flex-1" onClick={() => fileRef.current?.click()}><Upload />Import</Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importMaps(f); e.target.value = ""; }} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </aside>
      </div>
    </section>
  );
}
