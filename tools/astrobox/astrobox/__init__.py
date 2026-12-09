"""AstroBox: deterministic astronomy data cache and multi-core compute appliance."""
import os

# Enforce single-threaded BLAS per worker process before numpy imports
# to prevent thread-thrashing when using ProcessPoolExecutor.
for _var in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_var, "1")

__version__ = "0.1.0"
