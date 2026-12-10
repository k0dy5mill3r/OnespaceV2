/**
 * Onespace's registrations with Google and Microsoft. Paste the client IDs here; CLAUDE.md ("Cloud sync setup") says
 * how to get them. They aren't secrets: every copy of the app contains them. A service without one can't be chosen.
 */
export const CLIENTS = {
  /** Application (client) ID. One for every system. */
  onedrive: 'bb2e2805-853b-46d3-a0d3-301220f864e7',
  google: {
    /** Windows and macOS. Google gives desktop clients a "secret" too and asks for it, but doesn't treat it as one. */
    desktop: { id: '', secret: '' },
    /** Ends in ".apps.googleusercontent.com". Android has none here: Google knows that app by its package and signature. */
    ios: '',
  },
};
