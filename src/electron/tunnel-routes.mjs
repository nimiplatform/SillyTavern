/**
 * Canonical pc-app-tunnel route allowlist for SillyTavern.
 * Must stay 1:1 with `remote_access.routes` in `nimi.app.yaml`.
 * Uses ONLY exact segments and `:param` placeholders (zero `*` wildcards)
 * so every rule survives Kit's `sanitizeTunnelRouteRule()` and matches
 * deterministically in both `matchTunnelRoute()` and Go Runtime.
 * Strictly excludes admin, user-management, system, mcp, secrets,
 * plugin/extension install, and arbitrary provider backend proxy endpoints.
 */
export const SILLYTAVERN_MANIFEST_TUNNEL_ROUTES = Object.freeze([
  { path: '/csrf-token', methods: ['GET'], kind: 'http' },
  { path: '/version', methods: ['GET'], kind: 'http' },
  { path: '/thumbnail', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/css/user.css', methods: ['GET'], kind: 'http' },
  { path: '/api/ping', methods: ['POST'], kind: 'http' },
  { path: '/api/users/me', methods: ['GET'], kind: 'http' },
  { path: '/api/users/login', methods: ['POST'], kind: 'http' },
  { path: '/api/users/logout', methods: ['POST'], kind: 'http' },
  { path: '/api/characters/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/chats/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/chats/group/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/groups/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/worldinfo/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/settings/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/presets/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/themes/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/avatars/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/backgrounds/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/sprites/:action', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/images/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/images/list/:folder', methods: ['POST'], kind: 'http' },
  { path: '/api/image-metadata', methods: ['POST'], kind: 'http' },
  { path: '/api/image-metadata/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/image-metadata/folders/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/files/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/assets/get', methods: ['POST'], kind: 'http' },
  { path: '/api/assets/delete', methods: ['POST'], kind: 'http' },
  { path: '/api/assets/character', methods: ['POST'], kind: 'http' },
  { path: '/api/nimi-media/records', methods: ['GET'], kind: 'http' },
  { path: '/api/nimi-media/save', methods: ['POST'], kind: 'http' },
  { path: '/api/vector/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/quick-replies/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/moving-ui/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/stats/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/backups/chat/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/data-maid/:action', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/tokenizers/:tokenizer/:action', methods: ['POST'], kind: 'http' },
  { path: '/api/extensions/discover', methods: ['GET'], kind: 'http' },
  { path: '/backgrounds/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/backgrounds/:folder/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/characters/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/User%20Avatars/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/assets/:kind/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/assets/:kind/:character/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/user/images/:character/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/user/files/:file', methods: ['GET', 'HEAD'], kind: 'http' },
]);

export const SILLYTAVERN_TUNNEL_ROUTES = Object.freeze(
  SILLYTAVERN_MANIFEST_TUNNEL_ROUTES.map((entry) => Object.freeze({
    path: entry.path,
    methods: Object.freeze([...entry.methods]),
    websocket: false,
  })),
);
