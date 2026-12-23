// Settings used only while ListFlow moves to another server (hosting variables):
// MOVE_TOKEN        lets the new server copy all data from /move/export
// LISTFLOW_PAUSED=1 nobody can change anything and nothing syncs, while the last copy is made
// LISTFLOW_LOOK_ONLY=1 a test copy: look, but change nothing
// MOVED_TO          the new address: every visit to this one is sent there, and nothing syncs here
export const movedTo = () => {
  const u = (process.env.MOVED_TO || "").trim().replace(/\/+$/, "");
  return /^https:\/\/[^/\s]+$/.test(u) ? u : "";
};
/** A test copy on the new server: pages can be looked at, nothing can be saved or connected. */
export const lookOnly = () => process.env.LISTFLOW_LOOK_ONLY === "1";
export const paused = () => process.env.LISTFLOW_PAUSED === "1";
