/* ============================================================================
   Delta Research Terminal — Table Components
   Virtualized, sortable, accessible data tables
   ============================================================================ */

import React, { forwardRef, useMemo, useState, useCallback } from 'react';
import { cn } from '../../utils/cn';
import { List } from 'react-window';
import { AutoSizer } from 'react-virtualized-auto-sizer';
import { ChevronUp, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

/* ============================================================================
   TYPES
   ============================================================================ */

export interface Column<T> {
  key: string;
  header: string;
  accessor: (row: T) => React.ReactNode;
  width?: string | number;
  minWidth?: string | number;
  maxWidth?: string | number;
  align?: 'left' | 'center' | 'right';
  sortable?: boolean;
  sticky?: 'left' | 'right';
  renderHeader?: (props: { sortDirection: 'asc' | 'desc' | null; onSort: () => void }) => React.ReactNode;
  renderCell?: (value: React.ReactNode, row: T, index: number) => React.ReactNode;
  className?: string;
  headerClassName?: string;
}

export interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyAccessor: (row: T) => string;
  rowHeight?: number;
  overscan?: number;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  onSort?: (key: string, direction: 'asc' | 'desc') => void;
  onRowClick?: (row: T, index: number) => void;
  onRowDoubleClick?: (row: T, index: number) => void;
  selectedKeys?: Set<string>;
  onSelectionChange?: (keys: Set<string>) => void;
  emptyMessage?: string;
  loading?: boolean;
  className?: string;
  stickyHeader?: boolean;
  rowClassName?: (row: T, index: number) => string;
  virtualized?: boolean;
}

/* ============================================================================
   SORT INDICATOR
   ============================================================================ */

function SortIndicator({ direction }: { direction: 'asc' | 'desc' | null }) {
  if (!direction) return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--color-muted-foreground)]">
      <line x1="12" y1="5" x2="12" y2="19"></line>
      <polyline points="19 12 12 19 5 12"></polyline>
    </svg>
  );
  return direction === 'asc' ? (
    <ChevronUp width="14" height="14" className="text-[var(--color-accent)]" />
  ) : (
    <ChevronDown width="14" height="14" className="text-[var(--color-accent)]" />
  );
}

/* ============================================================================
   TABLE HEADER CELL
   ============================================================================ */

interface HeaderCellProps<T> {
  column: Column<T>;
  sortDirection: 'asc' | 'desc' | null;
  onSort: () => void;
}

function HeaderCell<T>({ column, sortDirection, onSort }: HeaderCellProps<T>) {
  const handleClick = () => {
    if (column.sortable) onSort();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key === 'Enter' || e.key === ' ') && column.sortable) {
      e.preventDefault();
      onSort();
    }
  };

  return (
    <th
      scope="col"
      style={{
        width: column.width,
        minWidth: column.minWidth,
        maxWidth: column.maxWidth,
        textAlign: column.align,
        position: column.sticky ? 'sticky' : undefined,
        left: column.sticky === 'left' ? 0 : undefined,
        right: column.sticky === 'right' ? 0 : undefined,
        zIndex: column.sticky ? 10 : undefined,
      }}
      className={cn(
        'px-3 py-2.5',
        'text-left',
        'font-semibold',
        'text-xs',
        'uppercase',
        'tracking-wider',
        'text-[var(--color-muted-foreground)]',
        'bg-[var(--color-muted)]',
        'border-b',
        'border-[var(--color-border)]',
        'whitespace-nowrap',
        'transition-colors',
        column.sortable && 'cursor-pointer hover:bg-[var(--color-border)]',
        column.headerClassName
      )}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      tabIndex={column.sortable ? 0 : -1}
      aria-sort={sortDirection === 'asc' ? 'ascending' : sortDirection === 'desc' ? 'descending' : 'none'}
    >
      {column.renderHeader ? column.renderHeader({ sortDirection, onSort }) : (
        <div className="flex items-center gap-1.5">
          <span>{column.header}</span>
          {column.sortable && <SortIndicator direction={sortDirection} />}
        </div>
      )}
    </th>
  );
}

/* ============================================================================
   TABLE BODY ROW
   ============================================================================ */

interface RowProps<T> {
  row: T;
  index: number;
  columns: Column<T>[];
  selected: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onSelectionToggle?: () => void;
  className?: string;
}

function Row<T>({
  row,
  index,
  columns,
  selected,
  onClick,
  onDoubleClick,
  onSelectionToggle,
  className,
}: RowProps<T>) {
  return (
    <tr
      className={cn(
        'border-b border-[var(--color-border)]',
        'transition-colors',
        'hover:bg-[var(--color-muted)]',
        selected && 'bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)]',
        onClick && 'cursor-pointer',
        className
      )}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      tabIndex={onClick ? 0 : -1}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && onClick) {
          e.preventDefault();
          onClick();
        }
      }}
    >
      {columns.map((column) => (
        <td
          key={column.key}
          style={{
            width: column.width,
            minWidth: column.minWidth,
            maxWidth: column.maxWidth,
            textAlign: column.align,
            position: column.sticky ? 'sticky' : undefined,
            left: column.sticky === 'left' ? 0 : undefined,
            right: column.sticky === 'right' ? 0 : undefined,
            zIndex: column.sticky ? 5 : undefined,
          }}
          className={cn(
            'px-3 py-2',
            'text-sm',
            'text-[var(--color-foreground)]',
            'whitespace-nowrap',
            column.className
          )}
        >
          {column.renderCell
            ? column.renderCell(column.accessor(row), row, index)
            : column.accessor(row)}
        </td>
      ))}
    </tr>
  );
}

/* ============================================================================
   VIRTUALIZED ROW (react-window)
   ============================================================================ */

interface VirtualRowProps<T> {
  index: number;
  style: React.CSSProperties;
  data: {
    rows: T[];
    columns: Column<T>[];
    selectedKeys: Set<string>;
    onRowClick?: (row: T, index: number) => void;
    onRowDoubleClick?: (row: T, index: number) => void;
    onSelectionChange?: (keys: Set<string>) => void;
    rowClassName?: (row: T, index: number) => string;
  };
}

function VirtualRow<T>({
  index,
  style,
  data: { rows, columns, selectedKeys, onRowClick, onRowDoubleClick, onSelectionChange, rowClassName },
}: VirtualRowProps<T>) {
  const row = rows[index];
  const key = columns[0]?.key ? (row as any)[columns[0].key] : index;
  const selected = selectedKeys.has(String(key));

  const handleClick = () => onRowClick?.(row, index);
  const handleDoubleClick = () => onRowDoubleClick?.(row, index);
  const handleSelectionToggle = () => {
    if (onSelectionChange) {
      const newKeys = new Set(selectedKeys);
      if (selected) newKeys.delete(String(key));
      else newKeys.add(String(key));
      onSelectionChange(newKeys);
    }
  };

  return (
    <div style={style}>
      <Row
        row={row}
        index={index}
        columns={columns}
        selected={selected}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onSelectionToggle={handleSelectionToggle}
        className={rowClassName?.(row, index)}
      />
    </div>
  );
}

/* ============================================================================
   MAIN TABLE COMPONENT
   ============================================================================ */

export function Table<T>({
  columns,
  data,
  keyAccessor,
  rowHeight = 44,
  overscan = 5,
  sortBy,
  sortDirection,
  onSort,
  onRowClick,
  onRowDoubleClick,
  selectedKeys = new Set(),
  onSelectionChange,
  emptyMessage = 'No data available',
  loading = false,
  className,
  stickyHeader = true,
  rowClassName,
  virtualized = true,
}: TableProps<T>) {
  const [sortState, setSortState] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(() => {
    if (sortBy) return { key: sortBy, direction: sortDirection || 'asc' };
    return null;
  });

  const handleSort = useCallback(
    (key: string) => {
      let direction: 'asc' | 'desc' = 'asc';
      if (sortState?.key === key) {
        direction = sortState.direction === 'asc' ? 'desc' : 'asc';
      }
      setSortState({ key, direction });
      onSort?.(key, direction);
    },
    [sortState, onSort]
  );

  const isSelected = useCallback(
    (row: T) => selectedKeys.has(keyAccessor(row)),
    [selectedKeys, keyAccessor]
  );

  const handleSelectionToggle = useCallback(
    (row: T) => {
      if (!onSelectionChange) return;
      const key = keyAccessor(row);
      const newKeys = new Set(selectedKeys);
      if (newKeys.has(key)) newKeys.delete(key);
      else newKeys.add(key);
      onSelectionChange(newKeys);
    },
    [selectedKeys, keyAccessor, onSelectionChange]
  );

  // Loading state
  if (loading) {
    return (
      <div className="relative" style={{ minHeight: 300 }}>
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-2 border-[var(--color-border)] border-t-[var(--color-accent)]" />
        </div>
        <TableSkeleton columns={columns.length} rowCount={8} />
      </div>
    );
  }

  // Empty state
  if (data.length === 0) {
    return (
      <div className="border border-[var(--color-border)] rounded-xl overflow-hidden">
        <div className="p-12 text-center">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mx-auto text-[var(--color-muted-foreground)] mb-4">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="3" y1="9" x2="21" y2="9"></line>
            <line x1="9" y1="21" x2="9" y2="9"></line>
          </svg>
          <p className="text-[var(--color-muted-foreground)]">{emptyMessage}</p>
        </div>
      </div>
    );
  }

  const renderHeader = () => (
    <thead className={cn(stickyHeader && 'sticky top-0 z-10')}>
      <tr>
        {columns.map((column) => (
          <HeaderCell<T>
            key={column.key}
            column={column}
            sortDirection={sortState?.key === column.key ? sortState.direction : null}
            onSort={() => column.sortable && handleSort(column.key)}
          />
        ))}
      </tr>
    </thead>
  );

          const renderBody = () => {
    if (virtualized && data.length > 50) {
      const AutoSizerAny = AutoSizer as any;
      const ListAny = List as any;
      const autoSizer = (
        <AutoSizerAny disableHeight>
          {(size: { width: number; height: number }) => (
            <ListAny
              className="w-full"
              height={size.height}
              itemCount={data.length}
              itemSize={rowHeight}
              overscanCount={overscan}
              width={size.width}
              itemData={{
                rows: data,
                columns,
                selectedKeys,
                onRowClick,
                onRowDoubleClick,
                onSelectionChange: handleSelectionToggle,
                rowClassName,
              }}
            >
              {VirtualRow as any}
            </ListAny>
          )}
        </AutoSizerAny>
      );
      return autoSizer as React.ReactElement;
    }

    return (
      <tbody>
        {data.map((row, index) => (
          <Row<T>
            key={keyAccessor(row)}
            row={row}
            index={index}
            columns={columns}
            selected={isSelected(row)}
            onClick={() => onRowClick?.(row, index)}
            onDoubleClick={() => onRowDoubleClick?.(row, index)}
            onSelectionToggle={() => handleSelectionToggle(row)}
            className={rowClassName?.(row, index)}
          />
        ))}
      </tbody>
    );
  };

  return (
    <div className={cn('border border-[var(--color-border)] rounded-xl overflow-hidden', className)}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse" role="grid">
          {renderHeader()}
          {renderBody()}
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
   TABLE SKELETON
   ============================================================================ */

interface TableSkeletonProps {
  columns: number;
  rowCount: number;
}

function TableSkeleton({ columns, rowCount }: TableSkeletonProps) {
  return (
    <div className="w-full" style={{ minHeight: rowCount * 44 }}>
      <div className="bg-[var(--color-muted)] border-b border-[var(--color-border)]">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
          {Array.from({ length: columns }).map((_, i) => (
            <div key={i} className="px-3 py-2.5 h-6">
              <div className="skeleton h-4 w-3/4 rounded" />
            </div>
          ))}
        </div>
      </div>
      <div>
        {Array.from({ length: rowCount }).map((_, rowIndex) => (
          <div key={rowIndex} className="border-b border-[var(--color-border)]">
            <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
              {Array.from({ length: columns }).map((_, i) => (
                <div key={i} className="px-3 py-2 h-8">
                  <div className="skeleton h-4 w-full rounded" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ============================================================================
   TABLE CONTROLS (Pagination, Page Size, etc.)
   ============================================================================ */

export interface TableControlsProps {
  page: number;
  totalPages: number;
  totalRows: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: number[];
  showPageSizeSelector?: boolean;
}

export function TableControls({
  page,
  totalPages,
  totalRows,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  showPageSizeSelector = true,
}: TableControlsProps) {
  const startRow = totalRows === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(page * pageSize, totalRows);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-[var(--color-border)]">
      <div className="text-sm text-[var(--color-muted-foreground)]">
        Showing <span className="font-semibold">{startRow.toLocaleString()}</span> to{' '}
        <span className="font-semibold">{endRow.toLocaleString()}</span> of{' '}
        <span className="font-semibold">{totalRows.toLocaleString()}</span> rows
      </div>
      <div className="flex items-center gap-3">
        {showPageSizeSelector && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-[var(--color-muted-foreground)]">Rows per page:</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 text-sm border-[var(--color-border)] rounded-lg bg-[var(--color-card)] text-[var(--color-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-center gap-1">
          <button
            onClick={() => onPageChange(1)}
            disabled={page === 1}
            className="p-1.5 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="First page"
          >
            <ChevronLeft width="16" height="16" />
          </button>
          <button
            onClick={() => onPageChange(page - 1)}
            disabled={page === 1}
            className="p-1.5 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Previous page"
          >
            <ChevronLeft width="16" height="16" />
          </button>
          <span className="px-3 py-1.5 text-sm font-medium text-[var(--color-foreground)]">
            Page {page} of {totalPages}
          </span>
          <button
            onClick={() => onPageChange(page + 1)}
            disabled={page === totalPages}
            className="p-1.5 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Next page"
          >
            <ChevronRight width="16" height="16" />
          </button>
          <button
            onClick={() => onPageChange(totalPages)}
            disabled={page === totalPages}
            className="p-1.5 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Last page"
          >
            <ChevronRight width="16" height="16" />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   SORTABLE HEADER HELPER
   ============================================================================ */

interface SortThProps<T> {
  label: string;
  sortKey: string;
  sort: { key: string; direction: 'asc' | 'desc' } | null;
  onSort: (key: string) => void;
  className?: string;
  num?: boolean;
  children?: React.ReactNode;
}

export function SortTh<T>({
  label,
  sortKey,
  sort,
  onSort,
  className,
  num = false,
  children,
}: SortThProps<T>) {
  const isSorted = sort?.key === sortKey;
  const direction = isSorted ? sort.direction : null;

  return (
    <th
      scope="col"
      className={cn(
        'px-3 py-2.5',
        'font-semibold',
        'text-xs',
        'uppercase',
        'tracking-wider',
        'text-[var(--color-muted-foreground)]',
        'bg-[var(--color-muted)]',
        'border-b',
        'border-[var(--color-border)]',
        'whitespace-nowrap',
        'cursor-pointer',
        'hover:bg-[var(--color-border)]',
        'transition-colors',
        num && 'text-right',
        className
      )}
      onClick={() => onSort(sortKey)}
      style={{ userSelect: 'none' }}
      aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none'}
    >
      <div className="flex items-center gap-1.5">
        {children || label}
        {isSorted && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--color-accent)]">
            {direction === 'asc' ? (
              <polyline points="18 15 12 9 6 15"></polyline>
            ) : (
              <polyline points="6 9 12 15 18 9"></polyline>
            )}
          </svg>
        )}
        {!isSorted && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--color-muted-foreground)] opacity-50">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <polyline points="19 12 12 19 5 12"></polyline>
          </svg>
        )}
      </div>
    </th>
  );
}

/* ============================================================================
   TABLE PAGINATION HELPER
   ============================================================================ */

interface TablePaginationProps {
  page: number;
  totalPages: number;
  totalRows: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: number[];
}

export function TablePagination({
  page,
  totalPages,
  totalRows,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
}: TablePaginationProps) {
  return <TableControls {...{ page, totalPages, totalRows, pageSize, onPageChange, onPageSizeChange, pageSizeOptions }} />;
}

/* ============================================================================
   HOOK FOR TABLE STATE MANAGEMENT
   ============================================================================ */

export function useTableData<T>(
  data: T[],
  options: {
    defaultSort?: { key: string; direction: 'asc' | 'desc' };
    pageSize?: number;
  } = {}
) {
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(
    options.defaultSort || null
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(options.pageSize || 25);

  const sortedData = useMemo(() => {
    if (!sort) return data;
    return [...data].sort((a, b) => {
      const aVal = (a as any)[sort.key];
      const bVal = (b as any)[sort.key];
      if (aVal < bVal) return sort.direction === 'asc' ? -1 : 1;
      if (aVal > bVal) return sort.direction === 'asc' ? 1 : -1;
      return 0;
    });
  }, [data, sort]);

  const pagedData = useMemo(() => {
    const start = (page - 1) * pageSize;
    return sortedData.slice(start, start + pageSize);
  }, [sortedData, page, pageSize]);

  const totalPages = Math.ceil(sortedData.length / pageSize) || 1;

  const toggleSort = useCallback((key: string) => {
    setSort((prev) => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key, direction: 'asc' };
    });
    setPage(1);
  }, []);

  return {
    data: pagedData,
    allData: sortedData,
    sort,
    setSort,
    toggleSort,
    page,
    setPage,
    pageSize,
    setPageSize,
    totalPages,
    totalRows: sortedData.length,
  };
}