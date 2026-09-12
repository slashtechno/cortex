import { expect, test } from "bun:test";

const { mathTools } = await import("../src/tools/math.ts");
const mathEval = mathTools.find((t) => t.name === "math_eval")!;

test("math_eval is trust: sandboxed (safe, always available)", () => {
  expect(mathEval.trust).toBe("sandboxed");
});

test("evaluate does exact arithmetic, not lossy floating point", async () => {
  const result = (await mathEval.execute({ expression: "\\frac{1}{3} + \\frac{1}{6}" })) as { result: string };
  expect(result.result).toBe("1/2");
});

test("evaluate handles big integers exactly", async () => {
  const result = (await mathEval.execute({ expression: "2^{100}" })) as { result: string };
  expect(result.result).toBe("1267650600228229401496703205376");
});

test("solve finds roots of an equation for the given variable", async () => {
  const result = (await mathEval.execute({ expression: "x^2 - 4 = 0", op: "solve", variable: "x" })) as {
    solutions: string[];
  };
  expect(result.solutions.sort()).toEqual(["-2", "2"]);
});

test("solve without a variable returns an error instead of throwing", async () => {
  const result = (await mathEval.execute({ expression: "x + 1 = 5", op: "solve" })) as { error: string };
  expect(result.error).toMatch(/variable is required/);
});

test("an unparseable expression returns an error instead of throwing", async () => {
  const result = (await mathEval.execute({ expression: "2 +* 3" })) as { error: string };
  expect(result.error).toBeTruthy();
});

test("simplify reduces algebraically", async () => {
  const result = (await mathEval.execute({ expression: "\\sin(x)^2 + \\cos(x)^2", op: "simplify" })) as {
    result: string;
  };
  expect(result.result).toBe("1");
});
