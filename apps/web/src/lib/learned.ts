/**
 * The explanations of how to read a screen (a map's legend, what a section holds, what drives a clock) wait behind ⓘ;
 * the person can have them always in sight instead (Ajustes › Apariencia). Kept in this browser.
 */
const MODE = 'laru.explanations';

/** Whether the person wants every explanation whole, always. */
export const showAlways = () => { try { return localStorage.getItem(MODE) === 'always'; } catch { return false; } };
export const setShowAlways = (on: boolean) => { try { if (on) localStorage.setItem(MODE, 'always'); else localStorage.removeItem(MODE); } catch { /* private window: for this page only */ } };
