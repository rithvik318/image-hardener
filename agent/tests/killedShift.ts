/** Runs in its own process: starts a shift in argv[2] and dies at the build. */
import { setUp } from "./fakeShift.js";

const { machine, open } = setUp(process.argv[2]);
machine.killAt = "docker build --label";
const shift = await open();
await shift.run();
