import { useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

export type SortDirection = "asc" | "desc";

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDirection;
}

export type SortValue = string | number | boolean | null | undefined;

export interface UseTableDataOptions<T, K extends string> {
  defaultSort?: SortState<NoInfer<K>> | null;
  accessors: Record<K, (row: T) => SortValue>;
  initialPageSize?: number;
}

export interface TableDataResult<T, K extends string> {
  sort: SortState<K> | null;
  toggleSort: (key: K) => void;
  sortedRows: T[];
  pagedRows: T[];
  page: number;
  setPage: (page: number) => void;
  pageSize: number;
  setPageSize: (size: number) => void;
  totalRows: number;
  totalPages: number;
}

function compareSortValues(a: SortValue, b: SortValue): number {
  const aMissing = a === null || a === undefined || a === "";
  const bMissing = b === null || b === undefined || b === "";
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a - b;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return a === b ? 0 : a ? 1 : -1;
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function useTableData<T, K extends string = string>(
  rows: T[],
  options: UseTableDataOptions<T, K>
): TableDataResult<T, K> {
  const { defaultSort = null, accessors, initialPageSize = 10 } = options;
  const [sort, setSort] = useState<SortState<K> | null>(defaultSort);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const accessor = accessors[sort.key];
    if (!accessor) return rows;
    const factor = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((left, right) => {
      const av = accessor(left);
      const bv = accessor(right);
      const aMissing = av === null || av === undefined || av === "";
      const bMissing = bv === null || bv === undefined || bv === "";
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      return compareSortValues(av, bv) * factor;
    });
  }, [rows, sort, accessors]);

  const totalRows = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);

  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, safePage, pageSize]);

  const toggleSort = (key: K) => {
    setSort((prev) => {
      if (prev && prev.key === key) {
        return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
      }
      return { key, dir: "asc" };
    });
    setPage(1);
  };

  const setPageSize = (size: number) => {
    setPageSizeState(size);
    setPage(1);
  };

  return {
    sort,
    toggleSort,
    sortedRows,
    pagedRows,
    page: safePage,
    setPage,
    pageSize,
    setPageSize,
    totalRows,
    totalPages,
  };
}

export function SortTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  num,
  className,
  style,
}: {
  label: ReactNode;
  sortKey: K;
  sort: SortState<K> | null;
  onSort: (key: K) => void;
  num?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const active = sort?.key === sortKey;
  const ariaSort = active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined;
  const classes = [num ? "num" : "", className ?? ""].filter(Boolean).join(" ") || undefined;

  return (
    <th scope="col" className={classes} aria-sort={ariaSort} style={style}>
      <button type="button" className="sort" onClick={() => onSort(sortKey)}>
        {label}
        <span aria-hidden="true">{active ? (sort.dir === "asc" ? "↑" : "↓") : "↕"}</span>
      </button>
    </th>
  );
}

export function TablePagination({
  page,
  totalPages,
  totalRows,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  minRowsToShow = 10,
}: {
  page: number;
  totalPages: number;
  totalRows: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  minRowsToShow?: number;
}) {
  if (totalRows <= 0 || (totalPages <= 1 && totalRows <= minRowsToShow)) {
    return null;
  }

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalRows);

  return (
    <div className="pagination" style={{ marginTop: "var(--s3)" }}>
      <span role="status">
        Showing {start}–{end} of {totalRows}
      </span>
      {onPageSizeChange && (
        <label style={{ display: "inline-flex", alignItems: "center", gap: "var(--s1)" }}>
          <span className="muted" style={{ fontSize: "var(--text-xs)" }}>Rows:</span>
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            style={{
              minHeight: "2rem",
              padding: "0 var(--s2)",
              fontSize: "var(--text-xs)",
              width: "auto",
            }}
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        className="secondary"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        style={{ minHeight: "2rem", padding: "0 var(--s2)", fontSize: "var(--text-xs)" }}
      >
        ← Prev
      </button>
      <span style={{ fontSize: "var(--text-xs)", fontFamily: "var(--mono)" }}>
        {page} / {totalPages}
      </span>
      <button
        type="button"
        className="secondary"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
        style={{ minHeight: "2rem", padding: "0 var(--s2)", fontSize: "var(--text-xs)" }}
      >
        Next →
      </button>
    </div>
  );
}
