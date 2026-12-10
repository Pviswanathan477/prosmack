/** Identifies the deployed version (Vercel sets VERCEL_GIT_COMMIT_SHA at build and run time). */
export const APP_BUILD = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.APP_BUILD || '').slice(0, 12);
