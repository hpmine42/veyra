// Validates the example documents EMBEDDED IN THE SCHEMA against the schema itself.
// If the schema's own examples don't validate, the schema and prose have drifted.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(readFileSync(resolve(ROOT, "VEYRA_IR_SCHEMA.json"), "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
const validate = ajv.compile(schema);

const examples: unknown[] = schema.examples ?? [];
let failed = 0;
console.log(`Schema self-check: ${examples.length} embedded example(s)`);
examples.forEach((ex, i) => {
  const ok = validate(ex);
  console.log(`  ${ok ? "PASS" : "FAIL"}  examples[${i}]`);
  if (!ok) { failed++; console.log("        " + JSON.stringify(validate.errors)); }
});
if (!examples.length) { console.log("  FAIL  schema has no embedded examples"); failed++; }
console.log(failed ? `\n${failed} failure(s)` : "\nSCHEMA EXAMPLES OK");
process.exit(failed ? 1 : 0);
