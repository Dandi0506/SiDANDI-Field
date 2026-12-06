export type SwClientMessage =
  | { readonly type: 'SKIP_WAITING' }
  | { readonly type: 'CLEAR_SHELL_CACHE' };

export function postMessageToServiceWorker(
  worker: ServiceWorker | null | undefined,
  message: SwClientMessage,
): boolean {
  if (!worker) return false;
  worker.postMessage(message);
  return true;
}
