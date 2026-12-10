"use client";

import React, { useMemo, useState } from "react";
import { BadgeCheck, Coins, Download, RefreshCcw, Trophy, TrendingDown, Users } from "lucide-react";
import { PageHeader, Section } from "@/components/ui/PageHeader";
import { EmptyPanel, ErrorState, LoadingState } from "@/components/ui/States";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FilterSelect, SearchInput } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { Pill } from "@/components/ui/StatusBadge";
import { KpiCard } from "@/components/charts/Charts";
import { useAsync } from "@/lib/useAsync";
import {
  filterPoints,
  getChallengePointsOverview,
  pointsCsv,
  pointsTotals,
  type ChallengePointsRow,
  type PointsSort,
} from "@/lib/data/challenge-points";
import { MAX_POINTS, PENALTY_PER_MISSED_DAY } from "@/lib/challenge-points";

const STAGE_FILTERS = [
  { value: "", label: "All members" },
  { value: "redeemable", label: "Has redeemable points" },
  { value: "completed", label: "Finished all 30 tasks" },
  { value: "confirmed", label: "Confirmed, still in progress" },
  { value: "behind", label: "Negative balance" },
  { value: "not_started", label: "No tasks yet" },
];

const SORT_OPTIONS: { value: PointsSort; label: string }[] = [
  { value: "net", label: "Sort: points" },
  { value: "tasks", label: "Sort: tasks completed" },
  { value: "recent", label: "Sort: most recent task" },
  { value: "earned", label: "Sort: points earned" },
  { value: "redeemable", label: "Sort: redeemable" },
  { value: "name", label: "Sort: name" },
];

const number = (value: number) => value.toLocaleString("en-IN");
const signed = (value: number) => (value < 0 ? `-${number(Math.abs(value))}` : number(value));

/** Day, month and year in IST: the date an admin would quote in a conversation. */
const day = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(new Date(value))
    : null;

const time = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(new Date(value))
    : null;

/** What stage a member has reached, in one glance. */
function StagePill({ row }: { row: ChallengePointsRow }) {
  if (row.redeemable_points > 0) return <Pill tone="success" icon="check" size="sm">{number(row.redeemable_points)} redeemable</Pill>;
  if (row.completed_tasks === 30) return <Pill tone="info" icon="check" size="sm">All 30 done</Pill>;
  if (row.net_points < 0) return <Pill tone="danger" icon="alert" size="sm">Behind</Pill>;
  if (row.confirmed_points > 0) return <Pill tone="info" icon="dot" size="sm">{number(row.confirmed_points)} confirmed</Pill>;
  if (row.completed_tasks > 0) return <Pill tone="neutral" icon="clock" size="sm">In progress</Pill>;
  return <Pill tone="warning" icon="clock" size="sm">Not started</Pill>;
}

/** Name, email and member number: enough to identify the person acted on. */
function MemberCell({ row }: { row: ChallengePointsRow }) {
  return (
    <div className="min-w-0">
      <p className="truncate font-medium text-[var(--foreground)]">{row.name}</p>
      <p className="truncate text-xs text-[var(--muted)]">
        {row.email}
        {row.member_number ? ` · ${row.member_number}` : ""}
      </p>
    </div>
  );
}

export interface ChallengePointsOverviewProps {
  /** The section this page is mounted in, for the breadcrumb trail. */
  section: { label: string; href: string };
}

/**
 * Every member's challenge points, and what they did to earn them: name,
 * tasks completed, points and the date they last saved a task, with the
 * breakdown behind it.
 *
 * One component serves both /admin/points and /super-admin/points, so the two
 * sections can never drift into quoting different figures for the same member.
 * Read-only: discounts are still recorded from Task Progress, where the task
 * history that justifies them is on screen.
 */
export function ChallengePointsOverview({ section }: ChallengePointsOverviewProps) {
  const { data, error, loading, reload } = useAsync(getChallengePointsOverview);
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("");
  const [sort, setSort] = useState<PointsSort>("net");

  const rows = useMemo(() => data ?? [], [data]);
  const visible = useMemo(() => filterPoints(rows, { search, stage, sort }), [rows, search, stage, sort]);
  const totals = useMemo(() => pointsTotals(rows), [rows]);

  const download = () => {
    const blob = new Blob([pointsCsv(visible)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `challenge-points-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const columns: DataColumn<ChallengePointsRow>[] = [
    { key: "member", header: "Member", cell: (row) => <MemberCell row={row} />, hideOnCard: true },
    {
      key: "tasks",
      header: "Tasks completed",
      cell: (row) => (
        <span className="tabular-nums">
          <strong className="text-[var(--foreground)]">{row.completed_tasks}</strong>
          <span className="text-[var(--muted)]"> / 30</span>
        </span>
      ),
    },
    {
      key: "net",
      header: "Points",
      cell: (row) => (
        <span className="tabular-nums">
          <strong className={row.net_points < 0 ? "text-[var(--warning)]" : "text-[var(--foreground)]"}>
            {signed(row.net_points)}
          </strong>
          {row.earned_points !== row.net_points && (
            <span className="block text-xs text-[var(--muted)]">{number(row.earned_points)} earned</span>
          )}
        </span>
      ),
    },
    {
      key: "date",
      header: "Date",
      cell: (row) =>
        row.last_task_at ? (
          <span className="whitespace-nowrap">
            {day(row.last_task_at)}
            <span className="block text-xs text-[var(--muted)]">{time(row.last_task_at)}</span>
          </span>
        ) : (
          <span className="text-[var(--muted)]">No tasks yet</span>
        ),
    },
    {
      key: "confirmed",
      header: "Confirmed",
      cell: (row) => (
        <span className="tabular-nums">
          {number(row.confirmed_points)}
          {row.pending_points > 0 && (
            <span className="block text-xs text-[var(--muted)]">+{number(row.pending_points)} pending</span>
          )}
        </span>
      ),
    },
    {
      key: "deducted",
      header: "Deducted",
      cell: (row) =>
        row.penalty_points > 0 ? (
          <span className="tabular-nums text-[var(--warning)]">
            &minus;{number(row.penalty_points)}
            <span className="block text-xs text-[var(--muted)]">{row.missed_days} missed {row.missed_days === 1 ? "day" : "days"}</span>
          </span>
        ) : (
          <span className="text-[var(--muted)]">&mdash;</span>
        ),
    },
    { key: "redeemed", header: "Redeemed", cell: (row) => <span className="tabular-nums">{row.redeemed_points ? number(row.redeemed_points) : "—"}</span> },
    { key: "stage", header: "Stage", cell: (row) => <StagePill row={row} /> },
  ];

  const filtered = Boolean(search.trim() || stage);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Challenge Points"
        description={`Who holds points and what they have done to earn them. Tasks 1–20 are worth 50 points each and 21–30 are worth 100, confirmed at task 10, 20 and 30, up to ${number(MAX_POINTS)}. Every empty day in the 40-day window deducts ${PENALTY_PER_MISSED_DAY}.`}
        breadcrumbs={[{ label: section.label, href: section.href }, { label: "Challenge Points" }]}
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={reload} disabled={loading} icon={<RefreshCcw className="h-3.5 w-3.5" />}>
              {loading ? "Refreshing…" : "Refresh"}
            </Button>
            <Button size="sm" variant="outline" onClick={download} disabled={!visible.length} icon={<Download className="h-3.5 w-3.5" />}>
              Export CSV
            </Button>
          </div>
        }
      />

      {error && !data && <ErrorState error={error} onRetry={reload} />}

      {loading && !data ? (
        <LoadingState variant="table" label="Loading challenge points" />
      ) : data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Members with a challenge" value={totals.members} context={`${totals.finished} finished all 30 tasks`} icon={<Users className="h-5 w-5" />} />
            <KpiCard label="Points earned" value={totals.earned} context={`${number(totals.tasksCompleted)} tasks completed`} icon={<Coins className="h-5 w-5" />} />
            <KpiCard label="Confirmed points" value={totals.confirmed} context={`${number(totals.redeemed)} already redeemed`} tone="info" icon={<BadgeCheck className="h-5 w-5" />} />
            <KpiCard
              label="Redeemable now"
              value={totals.redeemable}
              context={totals.penalty > 0 ? `${number(totals.penalty)} deducted for missed days` : "No deductions"}
              tone={totals.redeemable > 0 ? "success" : "neutral"}
              icon={<Trophy className="h-5 w-5" />}
            />
          </div>

          {totals.negative > 0 && (
            <p className="flex items-start gap-2 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-light)] p-4 text-sm text-[var(--muted)]">
              <TrendingDown className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" aria-hidden="true" />
              <span>
                <strong className="text-[var(--warning)]">
                  {totals.negative} {totals.negative === 1 ? "member has" : "members have"} a negative balance.
                </strong>{" "}
                Their confirmed milestones are intact; the deduction only reduces what can be redeemed. Filter to
                &ldquo;Negative balance&rdquo; to follow them up.
              </span>
            </p>
          )}

          <Section>
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <SearchInput value={search} onChange={setSearch} placeholder="Search member, email or number…" label="Search members" />
              <FilterSelect label="Filter by stage" value={stage} onChange={setStage} options={STAGE_FILTERS} />
              <FilterSelect label="Sort members" value={sort} onChange={(v) => setSort(v as PointsSort)} options={SORT_OPTIONS} />
            </div>

            {!visible.length ? (
              <EmptyPanel
                compact
                icon={<Coins className="h-6 w-6" aria-hidden="true" />}
                title={filtered ? "No members match these filters" : "No challenge points yet"}
                description={
                  filtered
                    ? "Try a different search or stage."
                    : "Members appear here once their challenge enrollment is active. Points are earned by saving daily tasks."
                }
              />
            ) : (
              <div className="-mx-5 -mb-5">
                <div className="px-5 md:px-0">
                  <DataTable
                    columns={columns}
                    rows={visible}
                    rowKey={(row) => row.enrollment_id}
                    cardTitle={(row) => <MemberCell row={row} />}
                    caption="Challenge points by member"
                    loading={loading}
                  />
                </div>
              </div>
            )}

            <p className="mt-4 text-xs text-[var(--muted)]">
              {visible.length} of {rows.length} challenge {rows.length === 1 ? "enrollment" : "enrollments"} · Times in IST ·
              Balances are calculated by the database from saved task completions. To apply a discount, open{" "}
              <a className="underline" href="/admin/task-progress">Task Progress</a>, where the member&rsquo;s task history is on screen.
            </p>
          </Section>
        </>
      )}
    </div>
  );
}
