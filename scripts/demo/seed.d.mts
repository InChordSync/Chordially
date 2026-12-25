export function seed(options: {
  api: string;
  secrets: unknown;
  save?: (secrets: unknown) => void;
  log?: (line: string) => void;
  wait?: (ms: number) => Promise<unknown>;
}): Promise<{
  subjects: {
    subjectId: string;
    accessMode: string;
    priceUsdc: string | null;
    units: { unitId: string; title: string }[];
  }[];
}>;
