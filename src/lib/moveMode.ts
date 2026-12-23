// Settings used only while ListFlow moves to another server (hosting variables):
// MOVE_TOKEN        lets the new server copy all data from /move/export
// LISTFLOW_PAUSED=1 nobody can change anything and nothing syncs, while the last copy is made
// MOVED_TO          the new address: every visit to this one is sent there, and nothing syncs here
export const movedTo = () => {
  const u = (process.env.MOVED_TO || "").trim().replace(/\/+$/, "");
  return /^https:\/\/[^/\s]+$/.test(u) ? u : "";
};
export const paused = () => process.env.LISTFLOW_PAUSED === "1";
