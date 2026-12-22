export const ENGINE_VERSIONS = [
  ...Array.from({ length: 10 }, (_, i) => `5.${9 - i}`),
  ...Array.from({ length: 28 }, (_, i) => `4.${27 - i}`),
];
export const BLUEPRINT_TYPES = [
  'blueprint', 'widget-blueprint', 'function', 'function-library', 'macro-library', 'material', 'control-rig', 'animation', 'behavior-tree', 'niagara', 'metasound', 'pcg',
] as const;
export const CLASS_TAGS = [
  'Actor', 'Pawn', 'Character', 'PlayerController', 'PlayerState', 'GameMode', 'GameState',
  'GameInstance', 'ActorComponent', 'Widget', 'AnimInstance', 'AIController', 'HUD',
  'Subsystem', 'FunctionLibrary', 'Interface', 'Other',
];
export const VISIBILITIES = ['public', 'unlisted', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export const EXPIRATIONS: Record<string, number | null> = {
  never: null, '1h': 3_600_000, '1d': 86_400_000, '1w': 604_800_000,
};
