/**
 * Per-widget design source storage (S4).
 *
 * A widget's design source is either its built-in package or a user override
 * written to `userData/designs/<fixedId>/`. Overrides survive config saves and
 * app restarts; "reset" removes them. Writes are staged in a temp directory and
 * swapped in, so a failed upload never leaves a half-written override.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export interface DesignFiles {
  html: string;
  css?: string;
  js?: string;
  /** Raw `widget.json` source (empty string when a design has none). */
  manifest: string;
}

/** Structural surface the shell needs (lets tests fake the store). */
export interface DesignSourceStoreLike {
  hasOverride(id: string): boolean;
  resolve(id: string, builtInDir: string): DesignFiles;
  write(id: string, files: DesignFiles): void;
  reset(id: string): void;
}

/** Fixed ids are url-safe slugs; anything else is rejected (no path traversal). */
const ID_PATTERN = /^[a-z0-9-]+$/;

export class DesignSourceStore implements DesignSourceStoreLike {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  dirFor(id: string): string {
    if (!ID_PATTERN.test(id)) throw new Error(`Invalid widget id "${id}"`);
    return join(this.#root, id);
  }

  hasOverride(id: string): boolean {
    return existsSync(this.dirFor(id));
  }

  /** Resolve a widget's source: its override if present, else the built-in dir. */
  resolve(id: string, builtInDir: string): DesignFiles {
    return this.hasOverride(id) ? this.#read(this.dirFor(id)) : this.#read(builtInDir);
  }

  /** Persist an override atomically (staged dir, then swap). */
  write(id: string, files: DesignFiles): void {
    const dest = this.dirFor(id);
    mkdirSync(this.#root, { recursive: true });
    const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`;
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    try {
      writeFileSync(join(tmp, "index.html"), files.html, "utf8");
      writeFileSync(join(tmp, "widget.json"), files.manifest, "utf8");
      if (files.css !== undefined) writeFileSync(join(tmp, "style.css"), files.css, "utf8");
      if (files.js !== undefined) writeFileSync(join(tmp, "widget.js"), files.js, "utf8");
      rmSync(dest, { recursive: true, force: true });
      renameSync(tmp, dest);
    } catch (error) {
      rmSync(tmp, { recursive: true, force: true });
      throw error;
    }
  }

  /** Remove the override so the widget falls back to its built-in package. */
  reset(id: string): void {
    rmSync(this.dirFor(id), { recursive: true, force: true });
  }

  #read(dir: string): DesignFiles {
    const htmlPath = join(dir, "index.html");
    if (!existsSync(htmlPath)) throw new Error(`design has no index.html: ${dir}`);
    const files: DesignFiles = { html: readFileSync(htmlPath, "utf8"), manifest: "" };
    const manifestPath = join(dir, "widget.json");
    if (existsSync(manifestPath)) files.manifest = readFileSync(manifestPath, "utf8");
    const cssPath = join(dir, "style.css");
    if (existsSync(cssPath)) files.css = readFileSync(cssPath, "utf8");
    const jsPath = join(dir, "widget.js");
    if (existsSync(jsPath)) files.js = readFileSync(jsPath, "utf8");
    return files;
  }
}
