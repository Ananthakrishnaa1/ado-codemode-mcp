import { createContext, runInContext, type Context } from "node:vm";
import { createInterface } from "node:readline";

// No host functions or host objects are injected into the guest realm.
let context: Context | undefined;
let finished = false;
const send = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
function evaluate(code: string): any {
  if (!context) throw new Error("No context");
  return runInContext(code, context, { timeout: 1000, displayErrors: false });
}
function pump() {
  const calls = JSON.parse(evaluate("JSON.stringify(__bridge.take())"));
  for (const call of calls) send({ type: "call", call });
  const snapshot = JSON.parse(evaluate("JSON.stringify(__bridge.snapshot())"));
  if (snapshot.done && !finished) {
    finished = true;
    send({ type: "done", snapshot });
    process.stdin.pause();
  }
}
const lines = createInterface({ input: process.stdin });
lines.on("line", line => {
  if (finished) return;
  try {
    const msg = JSON.parse(line);
    if (msg.type === "init" && !context) {
      context = createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false }, microtaskMode: "afterEvaluate",
      });
      evaluate("(" + msg.bootstrap + ")()");
      evaluate(msg.code);
    } else if (msg.type === "reply" && context) {
      // Embed JSON as a string literal, then parse it in the guest.
      evaluate("__bridge.reply(" + JSON.stringify(msg.id) + "," + JSON.stringify(msg.ok) +
        ",JSON.parse(" + JSON.stringify(JSON.stringify(msg.value)) + "))");
    } else throw new Error("Invalid worker message");
    pump();
  } catch (e) {
    finished = true;
    send({ type: "failure", error: e instanceof Error ? e.message : "Sandbox failed" });
    process.stdin.pause();
  }
});
