import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

export class WorkspaceError extends Error {}

/**
 * The one folder the agent is allowed to touch.
 *
 * Paths from the model are untrusted. `resolve()` turns a relative path into an
 * absolute one and rejects anything that ends up outside the root. It catches
 * `..`, absolute paths and symlinks that point out of the folder.
 */
export class Workspace {
  readonly root: string;

  private constructor(root: string) {
    this.root = root;
  }

  static async open(dir: string): Promise<Workspace> {
    // Canonicalize once, so the inside/outside checks compare real paths.
    return new Workspace(await realpath(path.resolve(dir)));
  }

  get name(): string {
    return path.basename(this.root);
  }

  /** Resolves `p` (relative to the root) and returns its absolute path, or throws. */
  async resolve(p: string): Promise<string> {
    const target = path.resolve(this.root, p.trim() === "" ? "." : p);
    this.assertInside(target, p);

    // The target may not exist yet, for example a file about to be written.
    // Check the real path of the nearest part that does exist, so a symlinked
    // folder inside the workspace can't point somewhere else.
    let existing = target;
    for (;;) {
      try {
        const real = await realpath(existing);
        this.assertInside(real, p);
        break;
      } catch (err) {
        if (err instanceof WorkspaceError) throw err;
        // A link to something that doesn't exist yet. Writing to it would create
        // the file wherever it points, which could be outside.
        if ((await lstat(existing).catch(() => null))?.isSymbolicLink()) {
          throw new WorkspaceError(`"${p}" is a broken link, so it isn't safe to use`);
        }
        const parent = path.dirname(existing);
        if (parent === existing) break;
        existing = parent;
      }
    }
    return target;
  }

  /** Path relative to the root, for showing to the user. */
  display(absolute: string): string {
    const rel = path.relative(this.root, absolute);
    return rel === "" ? "." : rel;
  }

  private assertInside(absolute: string, original: string): void {
    const rel = path.relative(this.root, absolute);
    if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
      throw new WorkspaceError(`"${original}" is outside the workspace folder`);
    }
  }
}
