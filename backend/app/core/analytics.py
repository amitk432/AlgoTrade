"""DuckDB settings shared by archive reads, Parquet scans and tick imports."""
import os


def duckdb_config(**defaults):
    if limit := os.getenv("DUCKDB_MEMORY_LIMIT"):
        defaults["memory_limit"] = limit
        # The mounted archive may be read-only. Spill onto the container's disk.
        defaults["temp_directory"] = f"/tmp/duckdb-{os.getpid()}"
        defaults["max_temp_directory_size"] = "2GB"
    if threads := os.getenv("DUCKDB_THREADS"):
        defaults["threads"] = int(threads)
    return defaults
