import { describe, expect, it } from 'vitest';
import { EvidenceRecord, IngestRequest, ItemKey, MAX_EVIDENCE_BATCH, PackManifest } from '../src';

const record = {
  evidenceId: '0195f3a0-7b1c-7000-8000-000000000001',
  deviceId: '0195f3a0-7b1c-7000-8000-0000000000aa',
  deviceSeq: 0,
  itemId: 'Q1.1',
  packVersion: '2026.12.0',
  mode: 'practise',
  response: 'b',
  presentedAt: '2026-12-09T09:58:00.000Z',
  activeMs: 30000,
  assisted: false,
  guessed: false,
  answeredAt: '2026-12-09T10:00:00.000Z',
};

describe('evidence contracts', () => {
  it('accepts a well-formed record', () => {
    expect(EvidenceRecord.parse(record)).toMatchObject({ itemId: 'Q1.1' });
  });

  it('rejects an unknown mode, a bad id and a non-ISO time', () => {
    expect(EvidenceRecord.safeParse({ ...record, mode: 'cheat' }).success).toBe(false);
    expect(EvidenceRecord.safeParse({ ...record, evidenceId: 'nope' }).success).toBe(false);
    expect(EvidenceRecord.safeParse({ ...record, answeredAt: 'yesterday' }).success).toBe(false);
  });

  it('bounds the batch size', () => {
    const many = Array.from({ length: MAX_EVIDENCE_BATCH + 1 }, () => record);
    expect(IngestRequest.safeParse({ records: many }).success).toBe(false);
    expect(IngestRequest.safeParse({ records: [] }).success).toBe(false);
    expect(IngestRequest.safeParse({ records: [record] }).success).toBe(true);
  });

  it('rejects server-owned fields a client tries to set', () => {
    for (const forged of [
      { correct: true },
      { trust: 'P' },
      { receivedAt: '2026-12-09T10:00:00.000Z' },
      { ingestSeq: 1 },
      { difficulty: 'easy' },
    ]) {
      expect(EvidenceRecord.safeParse({ ...record, ...forged }).success).toBe(false);
    }
  });

  it('validates the envelope only; records are checked one at a time by the server', () => {
    expect(IngestRequest.safeParse({ records: [{ garbage: true }, record] }).success).toBe(true);
  });
});

describe('pack contracts', () => {
  it('discriminates answer keys by response type', () => {
    const mc = {
      itemId: 'Q1.1',
      responseType: 'multiple_choice',
      correctChoiceId: 'b',
      choices: {
        a: { whyHtml: null, misconceptionId: 'M1a' },
        b: { whyHtml: null, misconceptionId: null },
      },
      solutionHtml: null,
      followUp: null,
    };
    expect(ItemKey.safeParse(mc).success).toBe(true);
    expect(ItemKey.safeParse({ ...mc, responseType: 'numeric' }).success).toBe(false);
  });

  it('requires a 64-character content hash in the manifest', () => {
    const manifest = {
      packId: 'p',
      unitId: 'u',
      subjectId: 's',
      packVersion: '1',
      schemaVersion: 1,
      builtAt: '2026-12-09T10:00:00.000Z',
      status: 'draft',
      files: [],
      contentHash: 'abc',
    };
    expect(PackManifest.safeParse(manifest).success).toBe(false);
    expect(PackManifest.safeParse({ ...manifest, contentHash: 'a'.repeat(64) }).success).toBe(true);
  });
});
