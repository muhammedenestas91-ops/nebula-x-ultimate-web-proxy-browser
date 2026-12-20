/**
 * Starting hints for AUTOMATIC mode. These only set the *first* attempt for a
 * host; afterwards the client's own measured outcomes (load success, JS error
 * bursts, empty-render detection, load time) decide, per user, locally.
 * Rationale: Fast mode does not rewrite JavaScript, so apps that route on
 * window.location (heavy SPAs) need the Compatibility engine.
 */
export const AUTO_HINTS: { compat: string[]; remote: string[] } = {
  compat: [
    "youtube.com", "x.com", "twitter.com", "discord.com", "instagram.com", "facebook.com", "spotify.com",
    "chatgpt.com", "figma.com", "web.whatsapp.com", "docs.google.com", "mail.google.com", "drive.google.com",
    "maps.google.com", "github.com", "linkedin.com", "tiktok.com", "twitch.tv", "netflix.com", "notion.so",
    "outlook.live.com", "app.slack.com", "pinterest.com", "medium.com",
    // Google search: when Google asks a shared server address for human verification, the reCAPTCHA
    // widget only runs where the page sees its real origin, i.e. in the Compatibility engine.
    "google.com",
  ],
  remote: [],
};
