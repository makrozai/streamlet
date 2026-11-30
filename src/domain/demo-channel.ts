/**
 * Channel id reserved for the Designer's demo data.
 *
 * The app seeds deterministic sample events into this channel so the Designer
 * preview and its "demo" URL render real content through the exact same
 * snapshot path an OBS Browser Source uses. It is never a real Kick channel id,
 * so demo events never leak into live stats.
 */
export const DEMO_CHANNEL = "preview";
