import { z } from 'zod';

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
const LINKEDIN_HOSTS = new Set(['linkedin.com', 'www.linkedin.com']);
const GITHUB_PATH_RE = /^\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/?$/;
const LINKEDIN_PATH_RE = /^\/in\/[A-Za-z0-9._%-]{1,100}\/?$/;

export function isValidGitHubProfileUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    if (!GITHUB_HOSTS.has(url.hostname.toLowerCase())) return false;
    if (url.search || url.hash) return false;
    return GITHUB_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

export function isValidLinkedInProfileUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    if (!LINKEDIN_HOSTS.has(url.hostname.toLowerCase())) return false;
    if (url.search || url.hash) return false;
    return LINKEDIN_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

export const githubUrlSchema = z
  .string()
  .trim()
  .max(200)
  .refine(isValidGitHubProfileUrl, 'Enter a valid HTTPS GitHub profile URL (e.g. https://github.com/username)');

export const linkedinUrlSchema = z
  .string()
  .trim()
  .max(250)
  .refine(isValidLinkedInProfileUrl, 'Enter a valid HTTPS LinkedIn profile URL (e.g. https://www.linkedin.com/in/username/)');
