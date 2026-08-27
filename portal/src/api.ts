export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers,
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  } & T;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload.error?.code || "REQUEST_FAILED",
      payload.error?.message || "Radnja nije uspjela.",
    );
  }
  return payload;
}

export function formJson(form: HTMLFormElement): Record<string, unknown> {
  const data = new FormData(form);
  const output: Record<string, unknown> = {};
  for (const [key, value] of data.entries()) output[key] = value;
  for (const checkbox of form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
    output[checkbox.name] = checkbox.checked;
  }
  return output;
}
