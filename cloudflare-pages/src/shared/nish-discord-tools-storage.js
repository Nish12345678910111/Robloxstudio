import { resolveNishDiscordToolSlug } from "./nish-discord-tools-seo.js";

export function sanitizeNishDiscordPresetForm(slug, form) {
  const safeForm = form && typeof form === "object" && !Array.isArray(form) ? { ...form } : {};
  if (resolveNishDiscordToolSlug(slug) === "poll-builder") delete safeForm.webhookUrl;
  return safeForm;
}

export function sanitizeNishDiscordPreset(preset) {
  if (!preset || typeof preset !== "object" || Array.isArray(preset)) return null;
  const slug = String(preset.slug || "");
  const safePreset = {
    ...preset,
    form: sanitizeNishDiscordPresetForm(slug, preset.form),
  };
  if (resolveNishDiscordToolSlug(slug) === "poll-builder") delete safePreset.webhookUrl;
  return safePreset;
}

export function sanitizeNishDiscordPresets(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map(sanitizeNishDiscordPreset)
    .filter(Boolean)
    .slice(0, 40);
}
