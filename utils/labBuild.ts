// Set only by the isolated Mac preview script. Keep ordinary and mobile builds unchanged.
declare const __LC_PREVIEW__: boolean;
export const labBuild = typeof __LC_PREVIEW__ !== 'undefined' && __LC_PREVIEW__;
