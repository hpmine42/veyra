/**
 * Naming rules for imported project files.
 *
 * Kept out of main.ts so they can be tested without a DOM. Both functions are pure:
 * the caller owns the set of existing names.
 */

/** Suffixes that are really Veyra source saved under a plain-text name. */
const PLAIN_TEXT = /\.(txt|text|md|vy\.txt)$/i;

/**
 * The name an imported file should get in the project, or null if it is not source.
 *
 * A `.txt` file is the common case of someone pasting a program into TextEdit or Notepad
 * and saving it. It is accepted and stored as `.vy`, because the highlighter, the worker
 * and the importer all key off that suffix.
 *
 * Binary formats are refused rather than renamed: a `.png` quietly turned into `.vy`
 * would look like a broken program instead of a wrong file.
 */
export function asVeyraName(name: string): string | null {
  if (/\.vy$/i.test(name)) return name.replace(/\.vy$/i, ".vy");
  // Extensionless files ("program", "main") are text as often as not.
  if (PLAIN_TEXT.test(name) || !/\.[^./\\]+$/.test(name)) {
    return name.replace(PLAIN_TEXT, "").replace(/\.vy$/i, "") + ".vy";
  }
  return null;
}

/**
 * A name that is not taken yet. Importing the same file twice must not overwrite the
 * copy being edited, so the second one becomes `name.2.vy`.
 */
export function freeName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const base = name.replace(/\.vy$/i, "");
  let i = 2;
  while (taken(`${base}.${i}.vy`)) i++;
  return `${base}.${i}.vy`;
}
