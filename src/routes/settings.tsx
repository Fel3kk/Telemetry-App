import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Download, FlaskConical } from "lucide-react";
import { ShellHeader, ShellPage } from "@/components/f1/ShellHeader";
import { Button } from "@/components/ui/button";
import { activeCareerLabel, getActiveCareer } from "@/lib/career";
import { createAccountBackup, downloadBackup } from "@/lib/settings-export";
import {
  applyThemePreference,
  getSavedThemePreference,
  saveThemePreference,
  type ThemePreference,
} from "@/lib/theme";

export const Route = createFileRoute("/settings")({
  head: () => ({ meta: [{ title: "Settings · F1 Telemetry Analyzer" }] }),
  component: SettingsPage,
});

const themes: { value: ThemePreference; label: string; description: string }[] = [
  { value: "dark", label: "Dark", description: "The standard dark appearance." },
  { value: "light", label: "Light", description: "A bright, high-contrast appearance." },
  {
    value: "liquid-glass",
    label: "Liquid glass (experimental)",
    description:
      "Layered translucent panels with refracted borders, specular highlights, and ambient color glows.",
  },
];

function SettingsPage() {
  const [theme, setTheme] = useState<ThemePreference>("dark");
  const [activeCareer, setActiveCareer] = useState<string | null>(null);
  const [careerName, setCareerName] = useState("Current career");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);

  useEffect(() => {
    const savedTheme = getSavedThemePreference();
    applyThemePreference(savedTheme);
    setTheme(savedTheme);
    const career = getActiveCareer();
    setActiveCareer(career);
    if (career) setCareerName(activeCareerLabel());
  }, []);

  function changeTheme(value: ThemePreference) {
    try {
      saveThemePreference(value);
      setTheme(value);
      setThemeError(null);
    } catch (error) {
      setThemeError(error instanceof Error ? error.message : String(error));
    }
  }

  async function exportData(scope: "career" | "all") {
    setExporting(true);
    setExportError(null);
    setExportMessage(null);
    try {
      if (scope === "career" && !activeCareer) {
        throw new Error("Choose a career before exporting its data.");
      }
      const archive = await createAccountBackup(
        scope === "career" && activeCareer
          ? { type: "career", careerSlot: activeCareer }
          : { type: "all" },
      );
      const date = new Date().toISOString().slice(0, 10);
      downloadBackup(
        archive,
        `f1-telemetry-${scope === "career" && activeCareer ? "career" : "account"}-backup-${date}.zip`,
      );
      setExportMessage("Backup downloaded.");
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <ShellHeader crumbs={[{ label: "Settings" }]} />
      <ShellPage>
        <div className="mx-auto max-w-3xl space-y-8">
          <section>
            <h1 className="text-2xl font-black sm:text-3xl">Settings</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Manage appearance and export your saved data.
            </p>
          </section>

          <section className="glass-surface rounded-xl border border-border bg-card/60 p-4 sm:p-6">
            <h2 className="text-lg font-bold">Appearance</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose how the app looks on this device.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {themes.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={theme === option.value}
                  onClick={() => changeTheme(option.value)}
                  className={`rounded-lg border p-4 text-left transition hover:border-primary/60 ${
                    theme === option.value
                      ? "border-primary bg-primary/10"
                      : "border-border bg-background/50"
                  }`}
                >
                  <span className="font-semibold">{option.label}</span>
                  {option.value === "liquid-glass" && (
                    <FlaskConical className="ml-2 inline h-4 w-4 text-primary" aria-hidden="true" />
                  )}
                  <span className="mt-2 block text-xs text-muted-foreground">
                    {option.description}
                  </span>
                </button>
              ))}
            </div>
            {themeError && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {themeError}
              </p>
            )}
          </section>

          <section className="glass-surface rounded-xl border border-border bg-card/60 p-4 sm:p-6">
            <h2 className="text-lg font-bold">Data export</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Download a ZIP backup of your account-owned data. Exports contain JSON table files;
              the full account backup also includes uploaded profile photos. Login credentials are
              never included.
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-background/50 p-4">
                <h3 className="font-semibold">Current career</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {activeCareer
                    ? `${careerName}: telemetry sessions and career name.`
                    : "Choose a career to export it."}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-4 w-full"
                  onClick={() => void exportData("career")}
                  disabled={exporting || !activeCareer}
                >
                  <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                  Export career ZIP
                </Button>
              </div>
              <div className="rounded-lg border border-border bg-background/50 p-4">
                <h3 className="font-semibold">Whole account database</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  All careers, sessions, saved track data, strategies, notes, profile records and
                  photo files.
                </p>
                <Button
                  type="button"
                  className="mt-4 w-full"
                  onClick={() => void exportData("all")}
                  disabled={exporting}
                >
                  <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                  Export full ZIP
                </Button>
              </div>
            </div>
            {exporting && (
              <p role="status" className="mt-4 text-sm text-muted-foreground">
                Preparing your ZIP backup…
              </p>
            )}
            {exportMessage && (
              <p role="status" className="mt-4 text-sm text-emerald-500">
                {exportMessage}
              </p>
            )}
            {exportError && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {exportError}
              </p>
            )}
          </section>
        </div>
      </ShellPage>
    </>
  );
}
