#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { errorMessage } from "./exec.js";
import { Shift } from "./shift.js";

try {
  const config = loadConfig(process.argv.slice(2));
  const shift = await Shift.open(config);
  try {
    if (config.mode === "status") {
      console.table(shift.status());
    } else {
      const summary =
        config.mode === "report-only"
          ? await shift.reportOnly()
          : await shift.run();
      console.log(JSON.stringify(summary, null, 2));
    }
  } finally {
    await shift.close();
  }
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
