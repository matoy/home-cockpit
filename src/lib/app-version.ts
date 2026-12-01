export interface AppVersionInfo {
  version: string;
  commitSha: string;
  commitDate: string;
  commitShortDate: string;
  commitUrl: string | null;
}

const COMMIT_URL_BASE = 'https://github.com/matoy/home-cockpit/commit/';

export function getAppVersionInfo(): AppVersionInfo {
  const version = (process.env.NEXT_PUBLIC_APP_VERSION || '0.1.0').trim();
  const commitSha = (process.env.NEXT_PUBLIC_GIT_COMMIT_SHA || 'dev').trim();
  const commitDate = (process.env.NEXT_PUBLIC_GIT_COMMIT_DATE || '').trim();
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(commitDate);
  const commitShortDate = dateMatch ? dateMatch[1] : '';
  const commitUrl = /^[0-9a-f]{7,40}$/i.test(commitSha)
    ? `${COMMIT_URL_BASE}${commitSha}`
    : null;

  return {
    version,
    commitSha,
    commitDate,
    commitShortDate,
    commitUrl,
  };
}

export const APP_VERSION_INFO = getAppVersionInfo();
