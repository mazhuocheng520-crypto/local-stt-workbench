export const desktopApiBaseUrl = "http://127.0.0.1:5174";

type ApiLocation = {
  protocol?: string;
  hostname?: string;
};

type ResolveApiUrlOptions = {
  baseUrl?: string | null;
  location?: ApiLocation | null;
};

const absoluteUrlPattern = /^[a-z][a-z\d+\-.]*:\/\//i;

export function normalizeApiBaseUrl(value: string | null | undefined) {
  return (value ?? "").trim().replace(/\/+$/, "");
}

export function isApiPath(value: string) {
  return value === "/api" || value.startsWith("/api/") || value.startsWith("/api?");
}

export function isTauriLikeLocation(location: ApiLocation | null | undefined) {
  const protocol = (location?.protocol ?? "").toLowerCase();
  const hostname = (location?.hostname ?? "").toLowerCase();
  return protocol === "tauri:" || hostname === "tauri.localhost" || hostname.endsWith(".tauri.localhost");
}

export function inferDefaultApiBaseUrl(location: ApiLocation | null | undefined = readBrowserLocation()) {
  return isTauriLikeLocation(location) ? desktopApiBaseUrl : "";
}

export function resolveApiUrl(value: string, options: ResolveApiUrlOptions = {}) {
  if (absoluteUrlPattern.test(value) || !isApiPath(value)) {
    return value;
  }

  const configuredBaseUrl = normalizeApiBaseUrl(options.baseUrl ?? import.meta.env.VITE_API_BASE_URL);
  const defaultBaseUrl = configuredBaseUrl ? "" : inferDefaultApiBaseUrl(options.location ?? readBrowserLocation());
  const baseUrl = configuredBaseUrl || defaultBaseUrl;

  return baseUrl ? `${baseUrl}${value}` : value;
}

export function apiUrl(value: string) {
  return resolveApiUrl(value);
}

function readBrowserLocation(): ApiLocation | null {
  return typeof window === "undefined" ? null : window.location;
}
