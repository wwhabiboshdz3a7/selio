/** Client HTTP minimal vers l'API Selio (service worker uniquement). */
export class ExtApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) {
    super(message);
  }
}

export async function apiRequest<T>(baseUrl: string, token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ExtApiError("network", "Le serveur Selio ne répond pas. Vérifiez votre connexion, puis réessayez.", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch {
    // Page HTML à la place de l'API : relais en panne ou serveur pas à jour.
    throw new ExtApiError(res.status >= 500 || res.status === 0 ? "server_down" : "server_outdated", res.status >= 500 ? `Le serveur Selio ne répond pas (erreur ${res.status}). Réessayez dans quelques minutes.` : "Le serveur Selio ne reconnaît pas l'extension. Il n'est peut-être pas à jour : réessayez plus tard.", res.status);
  }
  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ExtApiError(err?.code ?? "http", extErrorMessage(res.status, err?.message), res.status);
  }
  return json as T;
}

/** Message clair pour chaque échec de l'API, sans jargon. */
export function extErrorMessage(status: number, serverMessage?: string): string {
  if (status === 401) return "Jeton refusé (supprimé ou expiré). Ouvrez Selio dans ce navigateur pour relier l'extension à nouveau.";
  if (serverMessage && status < 500) return serverMessage;
  if (status === 404) return "Le serveur Selio ne connaît pas cette fonction. Mettez à jour l'extension, ou réessayez plus tard.";
  if (status === 426) return "Mettez à jour l'extension Selio.";
  if (status === 429) return "Trop d'essais d'affilée. Patientez quelques minutes.";
  if (status >= 500) return `Le serveur Selio ne répond pas (erreur ${status}). Réessayez dans quelques minutes.`;
  return `Erreur ${status}`;
}
