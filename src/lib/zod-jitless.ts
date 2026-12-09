/**
 * Turns off Zod's JIT in the browser. Import it first in instrumentation-client.ts.
 *
 * The CSP has no 'unsafe-eval' (docs/security-checklist.md, XSS). Zod's JIT
 * probes for eval with `Function("")` when an object schema is built, and the
 * browser blocks the probe and reports a CSP violation. Zod reads the flag at
 * schema construction, and some modules build schemas while they are imported
 * (the public env schema), so this has to run before them. That is why it is
 * a module of its own rather than a line in instrumentation-client.ts.
 */
import { z } from "zod";

z.config({ jitless: true });
