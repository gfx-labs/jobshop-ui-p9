// The specs `run-isolated.mjs` runs, and how it groups them (JOB-213).
// `affected.mjs` selects from `isolated`, so a spec that is not listed here
// is never picked by the preflight.

// Mocked /api/live specs: touch no controller state, safe at full parallelism.
export const mocked = [
  'timeline.spec.js',
  'trace-detail.spec.js',
  'trace-whole.spec.js',
];

// Live controller specs safe to run concurrently on one controller.
export const shared = [
  'desk.spec.js',
  'embeds.spec.js',
  'live.spec.js',
  'message-headers.spec.js',
  'search.spec.js',
  'shell.spec.js',
  'ticket-menu.spec.js',
  'title-links.spec.js',
  'trace-axis.spec.js',
  'turn-phase.spec.js',
];

// Alias for `run-isolated.mjs trace`.
export const trace = [
  'desk.spec.js',
  'live.spec.js',
  'search.spec.js',
  'shell.spec.js',
  'timeline.spec.js',
  'title-links.spec.js',
  'trace-axis.spec.js',
  'trace-detail.spec.js',
  'trace-whole.spec.js',
];

// Scales the shared worker pool: one worker, after the shared group.
export const poolControls = ['pool-controls.spec.js'];

// Rewrites the controller's config and reloads it: alone, last.
export const reload = ['embed-reload.spec.js'];

// What `run-isolated.mjs` runs with no arguments.
export const isolated = [...mocked, ...shared, ...poolControls, ...reload];
export const defaults = isolated;
