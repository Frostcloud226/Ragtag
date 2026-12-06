/**
 * Home screen palette.
 *
 * Warm "terminal sunrise" gradient for the wordmark, muted neutrals for
 * supporting copy so the logo and the prompt remain the focal points.
 */
export const colors = {
  brand: '#D97757',
  accent: '#E8896B',
  accentSoft: '#F0B49A',

  logoGradient: ['#FFD08A', '#F9AE7D', '#F08E7E', '#DE7E9C', '#C084C0', '#A38BDE'],

  muted: '#9BA1A6',
  faint: '#6B7280',
  // Terminals rarely synthesise bold for CJK glyphs, so bold text also gets a
  // brighter foreground; otherwise `**加粗**` looks unchanged.
  strong: '#F0EBE4',
  heading: '#F0B49A',
  code: '#C8A97E',
  link: '#7FA6C9',
  quote: '#8A8F98',
  hr: '#6B7280',
  border: '#7A5548',
  notice: '#E5C07B',
  success: '#8FBF7F',
  danger: '#E06C75',
  // Git-style diff rows: white text on solid green/red backgrounds.
  diffAddBackground: '#1F7A43',
  diffRemoveBackground: '#9E2B2B',
  diffText: '#FFFFFF',
} as const;
