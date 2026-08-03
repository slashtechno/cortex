"""Built-in calculator tool — safe mathematical expression evaluation."""

import ast
import json
import operator
import math


# Whitelist of allowed operators and functions
_OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Pow: operator.pow,
    ast.BitXor: operator.pow,  # ^ as power (not bitwise XOR)
    ast.Mod: operator.mod,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}

_ALLOWED_FUNCS = {
    "abs": abs,
    "round": round,
    "min": min,
    "max": max,
    "sum": sum,
    "int": int,
    "float": float,
    "sqrt": math.sqrt,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "asin": math.asin,
    "acos": math.acos,
    "atan": math.atan,
    "atan2": math.atan2,
    "log": math.log,
    "log10": math.log10,
    "log2": math.log2,
    "exp": math.exp,
    "pi": math.pi,
    "e": math.e,
    "ceil": math.ceil,
    "floor": math.floor,
    "trunc": math.trunc,
    "degrees": math.degrees,
    "radians": math.radians,
}

_ALLOWED_CONSTS = {
    "pi": math.pi,
    "e": math.e,
    "inf": math.inf,
    "nan": math.nan,
}


def _safe_eval(expr: str) -> float | int:
    """Safely evaluate a mathematical expression using AST.

    Only allows:
    - Numbers (int, float)
    - Basic operators (+, -, *, /, //, **, %)
    - Parentheses
    - Whitelisted functions (math.*, abs, round, etc.)
    - Constants (pi, e)
    """
    tree = ast.parse(expr.strip(), mode="eval")

    def _eval(node: ast.AST) -> float | int:
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        elif isinstance(node, ast.Constant):
            if isinstance(node.value, (int, float)):
                return node.value
            raise ValueError(f"Unsupported constant: {type(node.value).__name__}")
        elif isinstance(node, ast.UnaryOp):
            op = _OPERATORS.get(type(node.op))
            if op is None:
                raise ValueError(f"Unsupported operator: {type(node.op).__name__}")
            return op(_eval(node.operand))
        elif isinstance(node, ast.BinOp):
            op = _OPERATORS.get(type(node.op))
            if op is None:
                raise ValueError(f"Unsupported operator: {type(node.op).__name__}")
            return op(_eval(node.left), _eval(node.right))
        elif isinstance(node, ast.Call):
            func_name = node.func.id if isinstance(node.func, ast.Name) else None
            if func_name is None:
                raise ValueError("Only named functions are allowed")
            func = _ALLOWED_FUNCS.get(func_name)
            if func is None:
                raise ValueError(f"Unsupported function: {func_name}")
            args = [_eval(arg) for arg in node.args]
            return func(*args)
        elif isinstance(node, ast.Name):
            if node.id in _ALLOWED_CONSTS:
                return _ALLOWED_CONSTS[node.id]
            raise ValueError(f"Unknown variable: {node.id}")
        else:
            raise ValueError(f"Unsupported syntax: {type(node).__name__}")

    return _eval(tree.body)


def run(params: dict) -> dict:
    """Evaluate a mathematical expression.

    Params:
        expression: str — the mathematical expression to evaluate
            Examples: "2 + 2", "sqrt(144)", "pi * 5^2", "sin(30 * pi / 180)"
    """
    expr = params.get("expression", "")

    if not expr:
        return {"error": "expression is required"}

    try:
        result = _safe_eval(expr)
        # Format the result nicely
        if isinstance(result, float):
            # Avoid floating point display issues
            formatted = f"{result:g}"
            if "." in formatted or "e" in formatted.lower():
                return {"result": float(formatted), "expression": expr}
            return {"result": int(float(formatted)), "expression": expr}
        return {"result": result, "expression": expr}
    except ValueError as e:
        return {"error": str(e)}
    except Exception as e:
        return {"error": f"Evaluation error: {e}"}


if __name__ == "__main__":
    """CLI entry point for subprocess execution."""
    import sys
    import base64

    params = {}
    if "--params" in sys.argv:
        idx = sys.argv.index("--params")
        if idx + 1 < len(sys.argv):
            params = json.loads(base64.b64decode(sys.argv[idx + 1]).decode())

    result = run(params)
    print(json.dumps(result))
