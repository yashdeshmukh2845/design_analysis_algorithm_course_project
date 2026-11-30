import os
import json
import subprocess
import time
from typing import List, Optional
from app.algorithms.base import RouteResult

CPP_DIR = os.path.join(os.path.dirname(__file__), "cpp")
CPP_SOLVER_PATH = os.path.join(CPP_DIR, "solver.exe" if os.name == "nt" else "solver")

def is_cpp_solver_available() -> bool:
    if os.path.isfile(CPP_SOLVER_PATH) and os.access(CPP_SOLVER_PATH, os.X_OK):
        return True
    # Auto-compile if g++ is present on system
    cpp_src = os.path.join(CPP_DIR, "solver.cpp")
    if os.path.isfile(cpp_src):
        try:
            res = subprocess.run(["g++", "-O3", "-std=c++11", cpp_src, "-o", CPP_SOLVER_PATH], capture_output=True)
            if res.returncode == 0 and os.path.isfile(CPP_SOLVER_PATH):
                return True
        except Exception:
            pass
    return False

def solve_with_cpp(
    algorithm_name: str,
    cost_matrix: List[List[float]],
    distance_matrix: Optional[List[List[float]]] = None,
    time_matrix: Optional[List[List[float]]] = None,
    return_to_depot: bool = True
) -> Optional[RouteResult]:
    """
    Executes the high-performance native C++ DAA solver binary.
    Communicates via high-speed stdin/stdout JSON streaming.
    """
    if not is_cpp_solver_available():
        return None

    dist_mat = distance_matrix if distance_matrix is not None else cost_matrix
    time_mat = time_matrix if time_matrix is not None else cost_matrix

    payload = {
        "algorithm": algorithm_name,
        "cost_matrix": cost_matrix,
        "distance_matrix": dist_mat,
        "time_matrix": time_mat,
        "return_to_depot": return_to_depot
    }

    try:
        t0 = time.perf_counter()
        proc = subprocess.Popen(
            [CPP_SOLVER_PATH],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True
        )
        stdout_data, stderr_data = proc.communicate(input=json.dumps(payload))
        t1 = time.perf_counter()

        if proc.returncode != 0:
            print(f"C++ solver returned error: {stderr_data}")
            return None

        result_data = json.loads(stdout_data.strip())
        exec_sec = (t1 - t0)

        return RouteResult(
            algorithm=f"{result_data.get('algorithm', algorithm_name)} [Native C++ Core]",
            route=result_data.get("route", []),
            distance_km=float(result_data.get("distance_km", 0.0)),
            travel_time_min=float(result_data.get("travel_time_min", 0.0)),
            total_cost=float(result_data.get("cost", 0.0)),
            execution_time_sec=round(exec_sec, 6),
            is_optimal=bool(result_data.get("is_optimal", False)),
            complexity=result_data.get("complexity", "O(N² + K·N²) C++ Native"),
            nodes_explored=int(result_data.get("nodes_explored", 0)),
            nodes_pruned=int(result_data.get("nodes_pruned", 0)),
            execution_trace=[]
        )
    except Exception as e:
        print(f"C++ solver execution failed: {e}")
        return None
