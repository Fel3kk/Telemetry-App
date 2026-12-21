import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabase } from "./supabase";
import { answerSeasonQuestion } from "./season-ai.server";

const attachToken = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { data } =
    typeof window === "undefined" ? { data: { session: null } } : await supabase.auth.getSession();
  const token = data.session?.access_token;
  return next({ headers: token ? { Authorization: `Bearer ${token}` } : {} });
});

const Input = z.object({
  season: z.number().int().min(1).max(99),
  career: z
    .string()
    .regex(/^(driver|team)-[1-3]$/)
    .nullable(),
  question: z.string().trim().min(1).max(500),
  history: z
    .array(z.object({ q: z.string().max(500), a: z.string().max(2000) }))
    .max(4)
    .default([]),
});

export const askSeasonAnalyst = createServerFn({ method: "POST" })
  .middleware([attachToken])
  .validator((data: unknown) => Input.parse(data))
  .handler(({ data }) =>
    answerSeasonQuestion({
      authorization: getRequestHeader("authorization"),
      ...data,
    }),
  );
