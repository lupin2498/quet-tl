// Kiểm tra tĩnh mã JavaScript của bản web:  cd web && npx eslint@10 app tests tools
// (ESLint không nằm trong package.json: ứng dụng không cần nó; CI cài riêng. Không dùng gói `globals` — liệt kê tại đây.)
const names = (list) => Object.fromEntries(list.map((k) => [k, 'readonly']));

const browser = names([
  'window', 'document', 'navigator', 'location', 'history', 'performance', 'console', 'setTimeout', 'clearTimeout',
  'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'URL', 'URLSearchParams', 'Blob', 'File',
  'FileReader', 'Image', 'ImageData', 'Worker', 'WebAssembly', 'indexedDB', 'caches', 'fetch', 'Request', 'Response',
  'Headers', 'ResizeObserver', 'HTMLCanvasElement', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'DataTransfer',
  'OffscreenCanvas', 'createImageBitmap', 'ImageBitmap', 'Path2D', 'DOMException', 'TextEncoder', 'TextDecoder', 'crypto',
  'atob', 'btoa', 'self', 'globalThis', 'matchMedia', 'getComputedStyle', 'structuredClone', 'queueMicrotask',
  'AbortController', 'AbortSignal', 'MessageChannel', 'postMessage', 'importScripts', 'IDBKeyRange', 'screen', 'devicePixelRatio',
  'innerWidth', 'innerHeight', 'visualViewport', 'FormData', 'clients', 'registration', 'skipWaiting', 'ClipboardEvent',
  'PointerEvent', 'DragEvent', 'KeyboardEvent', 'MouseEvent', 'launchQueue', 'BroadcastChannel', 'MutationObserver',
]);
const node = names(['process', 'Buffer']);

const rules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
  'no-const-assign': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-dupe-class-members': 'error',
  'no-redeclare': 'error',
  'no-unreachable': 'error',
  'no-self-assign': 'error',
  'no-fallthrough': 'error',
  'no-cond-assign': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-async-promise-executor': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-empty': ['error', { allowEmptyCatch: true }],
};

export default [
  { ignores: ['build/**', 'dist/**', 'node_modules/**', '.gradle/**'] },
  { files: ['app/**/*.js'], languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: browser }, rules },
  // kiểm thử + công cụ chạy bằng Node; hàm truyền cho page.evaluate chạy trong trình duyệt
  { files: ['tests/**/*.mjs', 'tools/**/*.mjs'], languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...browser, ...node } }, rules },
];
