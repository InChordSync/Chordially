export interface DeepLinkLogSink {
  log: (...args: unknown[]) => void;
}

declare const __DEV__: boolean | undefined;

const isDevBuild = (): boolean => {
  if (typeof __DEV__ !== 'undefined') {
    return Boolean(__DEV__);
  }
  return process.env.NODE_ENV !== 'production';
};

/**
 * Strips query parameters and fragments so tokens, challenge IDs,
 * or verification codes are never emitted to device logs.
 */
export const redactDeepLinkUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return '';
  }

  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    // Fallback for custom schemes or malformed URLs that URL() rejects
    const withoutQuery = trimmed.split('?')[0] ?? '';
    return withoutQuery.split('#')[0] ?? '';
  }
};

export const logDeepLinkReceived = (
  rawUrl: string,
  sink: DeepLinkLogSink = console,
): void => {
  if (!isDevBuild()) {
    return;
  }

  const safeUrl = redactDeepLinkUrl(rawUrl);
  if (!safeUrl) {
    return;
  }

  sink.log('Deep link received:', safeUrl);
};
