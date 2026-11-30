import { z } from "zod";

// Mindestlänge auch in Supabase (Auth › Providers › Email › Minimum password length) auf 10 setzen.
export const PASSWORD_MIN_LENGTH = 10;

export const passwordChangeSchema = z
  .object({
    password: z
      .string()
      .min(
        PASSWORD_MIN_LENGTH,
        `Das Passwort braucht mindestens ${PASSWORD_MIN_LENGTH} Zeichen.`,
      )
      .max(72, "Das Passwort darf höchstens 72 Zeichen haben."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    message: "Die beiden Passwörter stimmen nicht überein.",
    path: ["confirm"],
  });
