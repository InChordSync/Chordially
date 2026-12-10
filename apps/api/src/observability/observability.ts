import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** In-process request metrics, rendered in the Prometheus text format. */
export class Metrics {
  private readonly counts = new Map<string, number>();
  private readonly buckets = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
  private readonly latency = new Array<number>(this.buckets.length + 1).fill(0);
  private latencySum = 0;
  private latencyCount = 0;

  observe(method: string, route: string, status: number, seconds: number) {
    const key = `${method} ${route} ${status}`;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.latencySum += seconds;
    this.latencyCount += 1;
    const i = this.buckets.findIndex((b) => seconds <= b);
    this.latency[i === -1 ? this.buckets.length : i]! += 1;
  }

  /** Totals for the Console overview: no route labels with identifiers, nothing per learner. */
  summary() {
    let total = 0;
    let serverErrors = 0;
    let clientErrors = 0;
    for (const [key, n] of this.counts) {
      const status = Number(key.split(' ')[2]);
      total += n;
      if (status >= 500) serverErrors += n;
      else if (status >= 400) clientErrors += n;
    }
    const under = (limit: number) =>
      this.latency
        .slice(0, this.buckets.findIndex((b) => b === limit) + 1)
        .reduce((a, b) => a + b, 0);
    return {
      requests: total,
      clientErrors,
      serverErrors,
      meanLatencyMs: this.latencyCount
        ? Math.round((this.latencySum / this.latencyCount) * 1000)
        : null,
      under250ms: this.latencyCount ? under(0.25) / this.latencyCount : null,
    };
  }

  render(): string {
    const lines = ['# TYPE http_requests_total counter'];
    for (const [key, n] of [...this.counts].sort()) {
      const [method, route, status] = key.split(' ');
      lines.push(
        `http_requests_total{method="${method}",route="${route}",status="${status}"} ${n}`,
      );
    }
    lines.push('# TYPE http_request_duration_seconds histogram');
    let cumulative = 0;
    this.buckets.forEach((b, i) => {
      cumulative += this.latency[i] as number;
      lines.push(`http_request_duration_seconds_bucket{le="${b}"} ${cumulative}`);
    });
    lines.push(`http_request_duration_seconds_bucket{le="+Inf"} ${this.latencyCount}`);
    lines.push(
      `http_request_duration_seconds_sum ${this.latencySum}`,
      `http_request_duration_seconds_count ${this.latencyCount}`,
    );
    return `${lines.join('\n')}\n`;
  }
}

/**
 * The route as a template (/v1/studio/subjects/:subjectId/...), never the concrete URL: concrete URLs carry
 * identifiers and would make metrics labels unbounded.
 */
const routeOf = (req: Request): string =>
  req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : 'unmatched';

/**
 * Correlation id, structured access log and metrics. The log line holds the method, route template, status and
 * duration. It never holds headers, query strings, bodies, tokens, addresses or learner identifiers.
 */
export function observability(write: (line: string) => void, metrics: Metrics) {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    const requestId =
      typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', requestId);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const route = routeOf(req);
      metrics.observe(req.method, route, res.statusCode, seconds);
      write(
        JSON.stringify({
          level: res.statusCode >= 500 ? 'error' : 'info',
          msg: 'request',
          requestId,
          method: req.method,
          route,
          status: res.statusCode,
          durationMs: Math.round(seconds * 1000),
        }),
      );
    });
    next();
  };
}
