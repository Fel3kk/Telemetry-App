import { useState, type FormEvent } from "react";
import { Send, Sparkles } from "lucide-react";
import { askSeasonAnalyst } from "@/lib/season-ai.functions";

const SUGGESTIONS = [
  { label: "Head-to-head", question: "Compare my qualifying and race pace with my teammate." },
  { label: "Best comeback", question: "Which race had my biggest grid gain?" },
  {
    label: "Constructors battle",
    question: "How is the constructors championship battle shaping up?",
  },
  {
    label: "Latest double podium",
    question: "When was the last time our team got a double podium?",
  },
  {
    label: "Team pace comparison",
    question: "Compare driver qualifying and race pace across the team.",
  },
  {
    label: "Team consistency & DNFs",
    question: "Summarize team consistency, points, and DNF records.",
  },
];

type Turn = { question: string; answer: string };

export function SeasonAiAnalyst({ season, career }: { season: number; career: string | null }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(value: string) {
    const text = value.trim();
    if (!text || pending) return;
    setPending(true);
    setError(null);
    setQuestion("");
    try {
      const result = await askSeasonAnalyst({
        data: {
          season,
          career,
          question: text,
          history: turns.slice(-4).map(({ question: q, answer: a }) => ({ q, a })),
        },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTurns((current) => [...current, { question: text, answer: result.answer }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(question);
  }

  return (
    <section className="glass-surface mb-6 rounded-xl border border-white/10 bg-card/60 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="rounded-lg border border-primary/30 bg-primary/10 p-2 text-primary">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold">Season AI Analyst</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Ask about uploaded race results, qualifying gaps, teammate pace, and championship
            trends.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion.label}
            type="button"
            disabled={pending}
            onClick={() => void ask(suggestion.question)}
            className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-foreground/80 transition hover:bg-white/10 disabled:opacity-50"
          >
            {suggestion.label}
          </button>
        ))}
      </div>

      {turns.length > 0 && (
        <div className="mt-4 space-y-3">
          {turns.map((turn, index) => (
            <article
              key={`${index}-${turn.question}`}
              className="rounded-lg border border-white/10 bg-black/10 p-3 text-sm"
            >
              <p className="font-semibold">{turn.question}</p>
              <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{turn.answer}</p>
            </article>
          ))}
        </div>
      )}

      {pending && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          Reviewing your season data…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}

      <form onSubmit={submit} className="mt-4 flex gap-2">
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={500}
          placeholder="Ask a question about this season…"
          aria-label="Ask the season analyst"
          className="min-w-0 flex-1 rounded-md border border-white/15 bg-background/60 px-3 py-2 text-sm outline-none transition focus:border-primary/60"
        />
        <button
          type="submit"
          disabled={pending || !question.trim()}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          Ask
        </button>
      </form>
    </section>
  );
}
