// Phone side of the streamed NDJSON events (routes 2 and 3).
import type { ImportEvent } from "./scanSchema";

/** Splits text into lines as it arrives; calls onEvent for each complete JSON line. */
export function createNdjsonReader(onEvent: (e: ImportEvent) => void) {
  let buffer = "";
  const flush = (all: boolean) => {
    const lines = buffer.split("\n");
    buffer = all ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        // A broken line is skipped; the stream's done or error event still decides the outcome.
      }
    }
  };
  return {
    push(text: string) {
      buffer += text;
      flush(false);
    },
    end() {
      flush(true);
    },
  };
}

/** Reads a fetch response's body as events until it ends. */
export async function readItemStream(res: Response, onEvent: (e: ImportEvent) => void): Promise<void> {
  const reader = createNdjsonReader(onEvent);
  if (!res.body) {
    reader.push(await res.text());
    reader.end();
    return;
  }
  const decoder = new TextDecoder();
  const r = res.body.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    reader.push(decoder.decode(value, { stream: true }));
  }
  reader.push(decoder.decode());
  reader.end();
}

export interface UploadHandlers {
  onUploadProgress?: (fraction: number) => void;
  onUploaded?: () => void;
  onEvent: (e: ImportEvent) => void;
}

/**
 * POSTs a form with XMLHttpRequest, which (unlike fetch) reports upload progress,
 * and reads the streamed events from the response as they arrive.
 * Resolves with the HTTP status once the response has ended.
 */
export function uploadAndStream(
  url: string,
  form: FormData,
  handlers: UploadHandlers,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const reader = createNdjsonReader(handlers.onEvent);
    let seen = 0;
    const take = () => {
      if (xhr.status !== 200) return;
      const text = xhr.responseText;
      reader.push(text.slice(seen));
      seen = text.length;
    };
    xhr.open("POST", url);
    if (opts.timeoutMs) xhr.timeout = opts.timeoutMs;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) handlers.onUploadProgress?.(e.loaded / e.total);
    };
    xhr.upload.onload = () => handlers.onUploaded?.();
    xhr.onprogress = take;
    xhr.onload = () => {
      take();
      reader.end();
      resolve(xhr.status);
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.ontimeout = () => reject(new Error("timeout"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    opts.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}
