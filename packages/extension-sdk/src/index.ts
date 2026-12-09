/**
 * The contract between the platform core and a subject extension (SAD 9, R0-D). The core never imports a subject;
 * a subject registers an extension that describes the item types it adds and the checks that gate its content.
 */

/** Marking classes: O is objective and machine-marked. H (human) and A (assisted) are designed only in R0. */
export type MarkingClass = 'O' | 'H' | 'A';
export const IMPLEMENTED_MARKING_CLASSES: readonly MarkingClass[] = ['O'];

export interface ItemTypeDescriptor {
  /** Namespaced and versioned, e.g. math.numeric@1. */
  id: string;
  responseType: 'multiple_choice' | 'numeric';
  marking: MarkingClass;
}

/** A content check. It receives the unit source as plain data and returns problems; an empty list passes. */
export type ContentCheck = (source: unknown) => string[];

export interface SubjectExtension {
  /** Reverse-DNS-free short id, e.g. "mathematics". Also the subject id it serves. */
  id: string;
  version: string;
  itemTypes: readonly ItemTypeDescriptor[];
  /** Checks that must all pass before a version of this subject can be submitted, approved or published. */
  contentChecks: readonly ContentCheck[];
}

export const defineExtension = <E extends SubjectExtension>(ext: E): E => ext;

const ID = /^[a-z][a-z0-9-]{1,31}$/;
const ITEM_TYPE = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*@[1-9]\d*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** What is wrong with an extension, as a list. An empty list means it conforms to the SDK contract. */
export function conformanceProblems(ext: SubjectExtension): string[] {
  const problems: string[] = [];
  if (!ID.test(ext.id)) problems.push(`invalid extension id "${ext.id}"`);
  if (!SEMVER.test(ext.version)) problems.push(`invalid version "${ext.version}"`);
  if (ext.itemTypes.length === 0) problems.push('declares no item types');
  const seen = new Set<string>();
  for (const t of ext.itemTypes) {
    if (!ITEM_TYPE.test(t.id))
      problems.push(`item type "${t.id}" is not namespaced and versioned (name.type@n)`);
    if (seen.has(t.id)) problems.push(`duplicate item type ${t.id}`);
    seen.add(t.id);
    if (!IMPLEMENTED_MARKING_CLASSES.includes(t.marking))
      problems.push(`item type ${t.id}: marking class ${t.marking} is designed only in R0`);
  }
  if (ext.contentChecks.length === 0)
    problems.push('declares no content checks, so nothing gates its content');
  return problems;
}

/** The set of extensions a deployment runs. Duplicate subjects and item types are refused. */
export class ExtensionRegistry {
  private readonly byId = new Map<string, SubjectExtension>();
  private readonly types = new Map<string, string>();

  register(ext: SubjectExtension): void {
    const problems = conformanceProblems(ext);
    if (problems.length > 0)
      throw new Error(`Extension ${ext.id} does not conform: ${problems.join('; ')}`);
    if (this.byId.has(ext.id)) throw new Error(`Extension ${ext.id} is already registered`);
    for (const t of ext.itemTypes) {
      const owner = this.types.get(t.id);
      if (owner) throw new Error(`Item type ${t.id} is already provided by ${owner}`);
    }
    this.byId.set(ext.id, ext);
    for (const t of ext.itemTypes) this.types.set(t.id, ext.id);
  }
  get(subjectId: string) {
    return this.byId.get(subjectId);
  }
  list() {
    return [...this.byId.values()];
  }
  /** Runs the subject's checks. A subject with no extension is held to the core checks only, so this returns []. */
  check(subjectId: string, source: unknown): string[] {
    return this.byId.get(subjectId)?.contentChecks.flatMap((c) => c(source)) ?? [];
  }
}
