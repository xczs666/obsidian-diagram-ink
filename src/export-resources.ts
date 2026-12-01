import { abortable, abortError } from './source';

export interface HttpResource {
  status: number;
  headers: Record<string, string>;
  arrayBuffer: ArrayBuffer;
}
export type HttpReader = (url: string) => Promise<HttpResource>;

/** HTTP uses the host transport; local blobs/app resources still need Fetch. */
export async function resourceDataUrl(url: string, request: HttpReader, signal?: AbortSignal, defaultType = 'application/octet-stream'): Promise<string> {
  if (signal?.aborted) throw abortError();
  if (/^data:/i.test(url)) return url;
  let bytes: ArrayBuffer, contentType: string | undefined;
  if (/^https?:/i.test(url)) {
    // requestUrl has no abort parameter. Stop waiting promptly and never apply
    // a late response after cancellation; the host owns the in-flight request.
    const response = await abortable(Promise.resolve().then(() => request(url)), signal);
    if (response.status < 200 || response.status >= 300) throw new Error(`Resource HTTP ${response.status}: ${url}`);
    bytes = response.arrayBuffer;
    contentType = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
  } else if (/^(?:blob:|app:)/i.test(url)) {
    // requestUrl cannot resolve document-local blobs or bundled app resources.
    const response = await abortable(fetch(url, { signal }), signal);
    if (!response.ok) throw new Error(`Local resource HTTP ${response.status}`);
    bytes = await abortable(response.arrayBuffer(), signal);
    contentType = response.headers.get('content-type') ?? undefined;
  } else throw new Error(`Unsupported resource URL protocol: ${url.split(':')[0]}`);
  if (signal?.aborted) throw abortError();
  return `data:${contentType || defaultType};base64,${Buffer.from(bytes).toString('base64')}`;
}
