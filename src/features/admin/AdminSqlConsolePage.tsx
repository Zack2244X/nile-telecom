import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatNumber } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { Pagination } from '../../components/ui/Pagination';

interface SqlConsoleResponse {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  mode: 'read' | 'write' | 'mixed';
  totalChanges: number;
  statementStats: Array<{ kind: 'read' | 'write'; rowCount?: number; changes?: number }>;
  warnings: string[];
  durationMs: number;
}

interface SqlTableInfo {
  name: string;
  rows: number;
}

interface CrudTemplateResponse {
  table: string;
  kind: 'insert' | 'update' | 'delete';
  sql: string;
  targetPk: string | number | null;
}

const RESULTS_PAGE_SIZE = 10;
const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The exact SELECT the table browser writes into the editor (10 rows per page). */
function browseSqlFor(table: string, page: number): string {
  return `SELECT * FROM ${table}\nLIMIT ${RESULTS_PAGE_SIZE} OFFSET ${(page - 1) * RESULTS_PAGE_SIZE};`;
}

/** Recognize a browse SELECT so the old results table can page through the real table. */
function parseBrowseSql(sql: string): { table: string; page: number } | null {
  const bare = sql.replace(/--[^\n]*/g, ' ').replace(/;+\s*$/, '').trim();
  const m = /^SELECT\s+\*\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)\s+LIMIT\s+10\s+OFFSET\s+(\d+)$/i.exec(bare);
  if (!m) return null;
  return { table: m[1], page: Math.floor(Number(m[2]) / RESULTS_PAGE_SIZE) + 1 };
}

function SqlDataTable({ columns, rows }: { columns: string[]; rows: Record<string, unknown>[] }) {
  return (
    <div className="overflow-x-auto" dir="ltr">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="bg-[var(--bg-surface-muted)]">
            {columns.map((col) => (
              <th
                key={col}
                className="text-start font-semibold px-3 py-2.5 border-b border-[var(--border-hairline)] whitespace-nowrap text-[var(--text-primary)]"
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className={i % 2 === 0 ? 'bg-transparent' : 'bg-[var(--bg-surface-muted)]/40'}>
              {columns.map((col) => (
                <td
                  key={col}
                  className="px-3 py-2 border-b border-[var(--border-hairline)]/50 whitespace-nowrap font-mono text-[var(--text-secondary)]"
                >
                  {row[col] === null || row[col] === undefined ? (
                    <span className="italic opacity-50">NULL</span>
                  ) : (
                    String(row[col])
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type PanelActionTone = 'view' | 'insert' | 'update' | 'delete';

const PANEL_ACTION_TONES: Record<PanelActionTone, string> = {
  view: 'text-[var(--brand-primary)] border-[var(--brand-primary)]/35 hover:bg-[var(--brand-primary)]/10',
  insert: 'text-[var(--status-success)] border-[var(--status-success)]/35 hover:bg-[var(--status-success)]/10',
  update: 'text-[var(--status-warning)] border-[var(--status-warning)]/35 hover:bg-[var(--status-warning)]/10',
  delete: 'text-[var(--status-danger)] border-[var(--status-danger)]/35 hover:bg-[var(--status-danger)]/10',
};

function PanelAction({
  icon,
  label,
  tone,
  loading,
  onClick,
}: {
  icon: string;
  label: string;
  tone: PanelActionTone;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className={`min-h-[56px] rounded-xl border bg-[var(--bg-canvas)] p-2.5 flex flex-col items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-wait ${PANEL_ACTION_TONES[tone]}`}
    >
      <i className={`${loading ? 'fa-solid fa-spinner fa-spin' : icon} text-base`} aria-hidden="true" />
      <span className="text-xs font-bold">{label}</span>
    </button>
  );
}

/**
 * Left side panel (drawer) of the SQL console: hidden by default, opens from
 * the left edge of the page with its OWN scroll (independent from the page),
 * and holds the table picker + the CRUD operations. No SQL code is shown here.
 */
function SqlSidePanel({
  open,
  onClose,
  children,
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title: string;
}) {
  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="close panel backdrop"
          onClick={onClose}
          className="fixed inset-0 z-30 bg-black/30 cursor-default"
        />
      )}
      <aside
        aria-hidden={!open}
        className={`fixed inset-y-0 left-0 z-40 w-[320px] max-w-[88vw] transition-transform duration-300 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-full bg-[var(--bg-surface)] border-r border-[var(--border-hairline)] rounded-e-none rounded-r-2xl shadow-2xl flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-hairline)] shrink-0">
            <h2 className="text-sm font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <i className="fa-solid fa-table-columns text-[var(--brand-primary)]" aria-hidden="true" />
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="close panel"
              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] transition-colors"
            >
              <i className="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          </div>
          {/* Independent scroll area — scrolls on its own, not with the page */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">{children}</div>
        </div>
      </aside>
    </>
  );
}

export function AdminSqlConsolePage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const queryClient = useQueryClient();

  const [sql, setSql] = useState('');
  const [resultPage, setResultPage] = useState(1);
  // Which table is being browsed through the results table (10 rows per page).
  const [browse, setBrowse] = useState<{ table: string; page: number } | null>(null);
  const [lastWrite, setLastWrite] = useState<{ changes: number } | null>(null);
  // When a successful write triggers the automatic table refresh below, the
  // follow-up read must NOT clear the write-success banner.
  const keepWriteBannerRef = useRef(false);
  // Always-current mirror of the browse context, readable inside mutation
  // callbacks without depending on closure freshness.
  const browseRef = useRef<{ table: string; page: number } | null>(null);
  /** Update the browse context (state + ref) in one place. */
  const updateBrowse = (next: { table: string; page: number } | null) => {
    browseRef.current = next;
    setBrowse(next);
  };

  // Side panel state — hidden by default, opened from the button.
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTable, setPanelTable] = useState<string | null>(null);
  const [crudLoading, setCrudLoading] = useState<'insert' | 'update' | 'delete' | null>(null);
  // Scrolls the operations section into view inside the panel's own scroll.
  const opsSectionRef = useRef<HTMLDivElement | null>(null);

  const tablesQuery = useQuery({
    queryKey: ['admin', 'sql-tables'],
    queryFn: async () => {
      const res = await apiRequest<SqlTableInfo[]>('/api/v1/admin/sql/tables');
      return res.data;
    },
  });

  // Total row count of the browsed table — drives the page counter.
  const browseCountQuery = useQuery({
    queryKey: ['admin', 'sql-browse-count', browse?.table],
    enabled: Boolean(browse),
    queryFn: async () => {
      const res = await apiRequest<SqlConsoleResponse>('/api/v1/admin/sql', {
        method: 'POST',
        body: { sql: `SELECT COUNT(*) AS c FROM ${browse!.table}` },
      });
      return Number(res.data.rows[0]?.c ?? 0);
    },
  });

  const runMutation = useMutation({
    mutationFn: async (querySql: string) => {
      const { data } = await apiRequest<SqlConsoleResponse>('/api/v1/admin/sql', {
        method: 'POST',
        body: { sql: querySql },
      });
      return data;
    },
    onSuccess: (data) => {
      setResultPage(1);
      if (data.mode !== 'read') {
        setLastWrite({ changes: data.totalChanges });
        void queryClient.invalidateQueries({ queryKey: ['admin', 'sql-tables'] });
        void queryClient.invalidateQueries({ queryKey: ['admin', 'sql-browse-count'] });
        // After a successful write the browsed table reloads IMMEDIATELY, so
        // the user sees the updated rows directly without pressing anything.
        const current = browseRef.current;
        if (current) {
          keepWriteBannerRef.current = true;
          runMutation.mutate(browseSqlFor(current.table, current.page));
        }
      } else if (keepWriteBannerRef.current) {
        keepWriteBannerRef.current = false;
      } else {
        setLastWrite(null);
      }
    },
  });

  const result = runMutation.data;
  const isBrowseActive = browse !== null && result !== undefined && result.mode === 'read';
  const browseTotal = browseCountQuery.data;
  const browseTotalPages =
    browseTotal !== undefined ? Math.max(1, Math.ceil(browseTotal / RESULTS_PAGE_SIZE)) : 1;

  const clientTotalPages = result ? Math.max(1, Math.ceil(result.rows.length / RESULTS_PAGE_SIZE)) : 1;
  const safeResultPage = Math.min(resultPage, clientTotalPages);
  const displayRows = isBrowseActive
    ? result!.rows
    : result
      ? result.rows.slice((safeResultPage - 1) * RESULTS_PAGE_SIZE, safeResultPage * RESULTS_PAGE_SIZE)
      : [];
  const showingFrom = result && result.rows.length > 0 ? (safeResultPage - 1) * RESULTS_PAGE_SIZE + 1 : 0;
  const showingTo = result ? Math.min(safeResultPage * RESULTS_PAGE_SIZE, result.rows.length) : 0;

  /** Load a table into the results table below (page 1) and keep the editor in sync. */
  const openBrowse = (table: string, page: number) => {
    if (!SAFE_NAME.test(table)) return;
    updateBrowse({ table, page });
    const q = browseSqlFor(table, page);
    setSql(q);
    runMutation.mutate(q);
  };

  /** Re-read the current browse page without touching what is written in the editor. */
  const refreshBrowseRows = () => {
    if (browse) runMutation.mutate(browseSqlFor(browse.table, browse.page));
  };

  const onRun = () => {
    const parsed = parseBrowseSql(sql);
    if (parsed) {
      updateBrowse(parsed);
    } else if (/^\s*(insert|update|delete|replace)/i.test(sql)) {
      // A write statement KEEPS the current browse context so the results
      // table refreshes automatically right after the write succeeds.
    } else {
      updateBrowse(null);
    }
    runMutation.mutate(sql);
  };

  /** Pick a table in the side panel — scrolls its operations into view. */
  const pickTable = (name: string) => {
    setPanelTable(name);
    window.setTimeout(() => opsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  };

  /**
   * The data table appears ONLY after the user picks an operation in the side
   * panel. Picking a table alone never shows data. insert/update/delete load
   * a ready-to-run query with FRESH random values into the editor (every
   * click = different values) WITHOUT executing it — the user reviews the
   * values then presses «تشغيل».
   */
  const chooseOperation = async (kind: 'view' | 'insert' | 'update' | 'delete') => {
    if (!panelTable) return;
    if (kind === 'view') {
      openBrowse(panelTable, 1);
      setPanelOpen(false);
      toast.success(t('admin.sqlDataShownBelow'));
      return;
    }
    setCrudLoading(kind);
    try {
      const res = await apiRequest<CrudTemplateResponse>(
        `/api/v1/admin/sql/tables/${encodeURIComponent(panelTable)}/crud-template?kind=${kind}`,
      );
      // Fill the editor with the random query, then show the table data below
      // (a plain SELECT browse — the write query itself is NOT executed here).
      setSql(res.data.sql);
      updateBrowse({ table: panelTable, page: 1 });
      runMutation.mutate(browseSqlFor(panelTable, 1));
      setPanelOpen(false);
      toast.success(t('admin.sqlCrudLoaded'));
    } catch (err) {
      toast.error(
        err instanceof ApiClientError
          ? err.message
          : t('admin.sqlCrudFailed'),
      );
    } finally {
      setCrudLoading(null);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-bold text-[var(--text-primary)]">{t('admin.sqlTitle')}</h1>
      </header>

      {/* SQL editor — queries are written and run here */}
      <Card padding="md">
        <textarea
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          maxLength={20000}
          rows={7}
          spellCheck={false}
          dir="ltr"
          className="w-full font-mono text-[13px] leading-6 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)] p-3 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] resize-y"
          placeholder="SELECT * FROM CUSTOMERS;"
          aria-label="SQL query"
        />
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <Button
            type="button"
            onClick={onRun}
            disabled={runMutation.isPending || sql.trim().length === 0}
          >
            {runMutation.isPending ? t('admin.sqlRunning') : t('admin.sqlRun')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSql('');
              updateBrowse(null);
              setLastWrite(null);
            }}
            disabled={sql.length === 0}
          >
            {t('admin.sqlClear')}
          </Button>
          <Button
            type="button"
            variant="outline"
            icon="fa-solid fa-table-columns"
            onClick={() => setPanelOpen((v) => !v)}
            className="ms-auto"
          >
            {t('admin.sqlModalButton')}
          </Button>
        </div>
      </Card>

      {runMutation.isError && (
        <ErrorState
          message={runMutation.error instanceof ApiClientError ? runMutation.error.message : undefined}
          onRetry={onRun}
        />
      )}

      {runMutation.isPending && <CardListSkeleton rows={3} />}

      {result && !runMutation.isPending && (
        <>
          {lastWrite && (
            <div className="rounded-xl border border-[var(--status-success)]/40 bg-[var(--status-success)]/10 p-3.5">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--status-success)]">
                <i className="fa-solid fa-circle-check" aria-hidden="true" />
                {t('admin.sqlWriteSuccess')}
              </div>
              <div className="text-xs font-medium text-[var(--text-secondary)] mt-1 tabular-nums">
                {t('admin.sqlWriteChanges', { changes: formatNumber(lastWrite.changes, lang) })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
            {isBrowseActive && browseTotal !== undefined ? (
              <span className="px-2 py-1 rounded-lg bg-[var(--bg-surface-muted)] font-medium tabular-nums">
                {t('admin.sqlTotalRows', { total: formatNumber(browseTotal, lang) })}
              </span>
            ) : (
              <span className="px-2 py-1 rounded-lg bg-[var(--bg-surface-muted)] font-medium tabular-nums">
                {result.rowCount} {t('admin.sqlRows')}
              </span>
            )}
            <span className="tabular-nums">{result.durationMs} ms</span>
            {result.truncated && (
              <span className="text-[var(--status-warning)] font-medium">{t('admin.sqlTruncated')}</span>
            )}
            {isBrowseActive && (
              <button
                type="button"
                onClick={refreshBrowseRows}
                className="ms-auto inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] hover:underline"
              >
                <i className="fa-solid fa-rotate" aria-hidden="true" />
                {t('admin.sqlRefresh')}
              </button>
            )}
          </div>

          {result.warnings.length > 0 && (
            <Card padding="sm">
              <div className="text-xs font-semibold text-[var(--status-warning)] mb-1">
                {t('admin.sqlWarnings')}
              </div>
              <ul className="list-disc ps-5 space-y-0.5">
                {result.warnings.map((w, i) => (
                  <li key={i} className="text-xs text-[var(--text-secondary)]">{w}</li>
                ))}
              </ul>
            </Card>
          )}

          {result.rows.length > 0 ? (
            <Card padding="none" className="overflow-hidden">
              <SqlDataTable columns={result.columns} rows={displayRows} />
              <div className="px-3 pb-3">
                {isBrowseActive && browse ? (
                  <Pagination
                    page={browse.page}
                    totalPages={browseTotalPages}
                    onPageChange={(p) => openBrowse(browse.table, p)}
                  />
                ) : (
                  <>
                    <div className="text-[11px] text-[var(--text-secondary)] mb-1 tabular-nums">
                      {t('admin.sqlShowing', {
                        from: formatNumber(showingFrom, lang),
                        to: formatNumber(showingTo, lang),
                        total: formatNumber(result.rows.length, lang),
                      })}
                    </div>
                    <Pagination page={safeResultPage} totalPages={clientTotalPages} onPageChange={setResultPage} />
                  </>
                )}
              </div>
            </Card>
          ) : result.mode === 'read' ? (
            <Card padding="md">
              <p className="text-sm text-[var(--text-secondary)]">{t('admin.sqlNoRows')}</p>
            </Card>
          ) : null}
        </>
      )}

      {/* Left side panel: pick a table, then pick an operation — no data is
          shown until an operation is chosen. */}
      <SqlSidePanel open={panelOpen} onClose={() => setPanelOpen(false)} title={t('admin.sqlModalTitle')}>
        <div>
          <p className="text-xs font-bold text-[var(--text-secondary)] mb-2">{t('admin.sqlPickTableShort')}</p>
          <div className="space-y-1.5">
            {(tablesQuery.data ?? []).map((tbl) => (
              <button
                key={tbl.name}
                type="button"
                onClick={() => pickTable(tbl.name)}
                className={`w-full rounded-xl border p-2.5 text-start transition-colors ${
                  panelTable === tbl.name
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]/10'
                    : 'border-[var(--border-hairline)] hover:bg-[var(--bg-surface-muted)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <i className="fa-solid fa-table text-[10px] text-[var(--brand-primary)]" aria-hidden="true" />
                    <span className="font-mono text-xs font-bold text-[var(--text-primary)] truncate" dir="ltr">
                      {tbl.name}
                    </span>
                  </span>
                  <span className="text-[10px] text-[var(--text-secondary)] shrink-0 tabular-nums">
                    {formatNumber(tbl.rows, lang)} {t('admin.sqlRows')}
                  </span>
                </div>
              </button>
            ))}
          </div>
          {tablesQuery.isLoading && <CardListSkeleton rows={2} />}
        </div>

        {panelTable && (
          <div ref={opsSectionRef} className="pt-4 border-t border-[var(--border-hairline)]">
            <p className="text-xs font-bold text-[var(--text-secondary)] mb-2 flex items-center gap-1.5 flex-wrap">
              <span>{t('admin.sqlActionsFor')}</span>
              <span className="font-mono text-[var(--text-primary)]" dir="ltr">{panelTable}</span>
            </p>
            <div className="grid grid-cols-2 gap-2">
              <PanelAction
                icon="fa-solid fa-eye"
                label={t('admin.sqlViewData')}
                tone="view"
                onClick={() => chooseOperation('view')}
              />
              <PanelAction
                icon="fa-solid fa-plus"
                label={t('admin.sqlInsertRow')}
                tone="insert"
                loading={crudLoading === 'insert'}
                onClick={() => chooseOperation('insert')}
              />
              <PanelAction
                icon="fa-solid fa-pen"
                label={t('admin.sqlUpdateRow')}
                tone="update"
                loading={crudLoading === 'update'}
                onClick={() => chooseOperation('update')}
              />
              <PanelAction
                icon="fa-solid fa-trash"
                label={t('admin.sqlDeleteRow')}
                tone="delete"
                loading={crudLoading === 'delete'}
                onClick={() => chooseOperation('delete')}
              />
            </div>
          </div>
        )}
      </SqlSidePanel>
    </div>
  );
}
