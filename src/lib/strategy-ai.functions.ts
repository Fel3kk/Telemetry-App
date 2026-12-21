import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabase } from "./supabase";
import { generateAiStrategy } from "./strategy-ai.server";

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
  trackKey: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .max(64),
  raceLaps: z.number().int().min(3).max(100),
});

export const generateTyreStrategy = createServerFn({ method: "POST" })
  .middleware([attachToken])
  .validator((data: unknown) => Input.parse(data))
  .handler(({ data }) =>
    generateAiStrategy({
      authorization: getRequestHeader("authorization"),
      ...data,
    }),
  );
