---
name: symbolic_math
description: Exact algebra, calculus, series, limits and equation solving with sympy; no install or network.
---

# Symbolic math

Use this to compute exact algebra, calculus, series, limits, equation solving or matrix results instead of working them by hand.

## How to use it

Run `/opt/py/bin/python -c '...'` or a script with bash. That interpreter has sympy and needs no install or network. Plain `python3` and `uv run` do not have sympy.

```
/opt/py/bin/python -c 'from sympy import *; x=symbols("x"); print(latex(diff(x*exp(-x), x, 3)))'
```

Print `latex(result)` and put it in your reply between `$$` delimiters. Chat replies typeset `$$..$$`, `\(..\)` and `\[..\]`, so math needs no image or artifact. A single `$` is plain text.

## Notes

- For large exponents or orders, compute the general form first (`diff(f, x, n)` with a symbol `n` rarely simplifies; try small `n` and look for the pattern), then substitute.
- Check an answer by differentiating or substituting back: `simplify(lhs - rhs) == 0`.
