// Shared client state: cached meta + a stats refresher views can call.
let meta = {
  sources: [],
  findingStatuses: [],
  sortKeys: [],
  workModes: [],
  seniorityLevels: [],
  manualSourceTypes: [],
  services: {},
};
let statsRefresher = async () => {};

export function setMeta(m) {
  meta = { ...meta, ...m };
}
export function getMeta() {
  return meta;
}
export function setStatsRefresher(fn) {
  statsRefresher = fn;
}
export function refreshStats() {
  return statsRefresher();
}
