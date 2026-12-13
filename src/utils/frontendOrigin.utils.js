// FRONTEND_URL handling shared by the CORS allowlist and the emails that link
// back to the frontend.
//
// FRONTEND_URL may hold a comma-separated allowlist of deployed origins (for
// example "https://app.example,https://admin.example"). CORS needs every entry,
// but a link needs exactly one origin: appending a path to the raw value would
// produce "app.example,admin.example/reset-password".

// Used only when FRONTEND_URL is blank in development, so local links stay
// clickable without any configuration.
const LOCAL_DEVELOPMENT_ORIGIN = "http://localhost:3000";

// Same normalisation the CORS allowlist applies: split on commas, trim, drop
// the trailing slash. Empty entries are discarded.
export const parseConfiguredOrigins = (value = "") =>
  String(value ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

// Accepts only absolute http(s) origins and returns their canonical form
// ("scheme://host[:port]"). Wildcards, relative paths, credentials-in-URL and
// non-web schemes (javascript:, data:, ftp:) are rejected so a malformed value
// can never end up inside a link.
const toValidOrigin = (candidate) => {
  try {
    const url = new URL(candidate);

    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    if (url.username || url.password) return null;

    // `origin` also strips any path, query or fragment the operator added by
    // mistake, so the link can only ever point at the host itself.
    return url.origin;
  } catch {
    return null;
  }
};

// Exactly one usable origin from the allowlist, or null when there is none.
export const selectFrontendOrigin = (value = "") => {
  for (const candidate of parseConfiguredOrigins(value)) {
    const origin = toValidOrigin(candidate);

    if (origin) return origin;
  }

  return null;
};

// The single origin a frontend link must be built from.
//
// Throws instead of returning a partial value, so callers fail before an email
// is generated rather than sending a link nobody can open. A blank value may
// fall back to localhost in development; a value that was set but has no usable
// origin is a misconfiguration and always throws.
export const resolveFrontendOrigin = (
  value = "",
  { allowLocalFallback = false } = {}
) => {
  const origin = selectFrontendOrigin(value);

  if (origin) return origin;

  const isBlank = parseConfiguredOrigins(value).length === 0;

  if (isBlank && allowLocalFallback) return LOCAL_DEVELOPMENT_ORIGIN;

  throw new Error(
    "FRONTEND_URL must contain at least one valid http(s) frontend origin to build the password reset link."
  );
};
