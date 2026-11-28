const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
const LINKEDIN_HOSTS = new Set(['linkedin.com', 'www.linkedin.com']);
const GITHUB_PATH_RE = /^\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/?$/;
const LINKEDIN_PATH_RE = /^\/in\/[A-Za-z0-9._%-]{1,100}\/?$/;

export function validateGitHubUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !GITHUB_HOSTS.has(url.hostname.toLowerCase()) || url.search || url.hash || !GITHUB_PATH_RE.test(url.pathname)) {
      return 'Enter a valid HTTPS GitHub profile URL (e.g. https://github.com/username)';
    }
    return null;
  } catch {
    return 'Enter a valid HTTPS GitHub profile URL (e.g. https://github.com/username)';
  }
}

export function validateLinkedInUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !LINKEDIN_HOSTS.has(url.hostname.toLowerCase()) || url.search || url.hash || !LINKEDIN_PATH_RE.test(url.pathname)) {
      return 'Enter a valid HTTPS LinkedIn profile URL (e.g. https://www.linkedin.com/in/username/)';
    }
    return null;
  } catch {
    return 'Enter a valid HTTPS LinkedIn profile URL (e.g. https://www.linkedin.com/in/username/)';
  }
}
