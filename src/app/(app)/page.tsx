import Link from "next/link";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Plane,
  School,
  Vote,
} from "lucide-react";

import { ConflictList } from "@/components/jahr/conflict-list";
import { CoverImage } from "@/components/reisen/trip-cover";
import { getMe } from "@/lib/auth";
import {
  absenceRanges,
  summarizeAbsences,
  type AbsenceSummary,
} from "@/lib/absence-summary";
import { findConflicts } from "@/lib/conflicts";
import { addDays, daysBetween, todayInBerlin } from "@/lib/dates";
import { formatDate, formatDateRange } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import {
  loadEvents,
  loadPersons,
  loadTrips as loadUnlinkedTrips,
} from "@/server/planner/data";
import { checkinText } from "@/components/reisen/plan/item-text";
import { loadOpenPolls } from "@/server/polls/data";
import {
  loadCheckinReminders,
  loadTrips,
  type TripSummary,
} from "@/server/trips/data";
import { Card } from "@/components/ui/card";

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const me = await getMe();
  const today = todayInBerlin();
  const currentYear = Number(today.slice(0, 4));
  // Jahres-Umschalter der Zusammenfassung nur für Eltern, höchstens ±5 Jahre.
  const requestedYear = Number((await searchParams).jahr);
  const yearOffset =
    me.isParent && Number.isInteger(requestedYear)
      ? Math.max(-5, Math.min(5, requestedYear - currentYear))
      : 0;
  const summaryYear = currentYear + yearOffset;
  const supabase = await createClient();
  const [persons, trips, checkins, polls] = await Promise.all([
    loadPersons(supabase, me.householdId),
    loadTrips(supabase, me.householdId),
    loadCheckinReminders(supabase, me.householdId),
    loadOpenPolls(supabase, me.householdId, me.personId),
  ]);
  const nextTrip = trips.find(
    (t) => t.status !== "idea" && t.status !== "done" && t.end_date >= today,
  );
  // Nächste 12 Monate für Termine, Konflikte und Fristen; für die
  // Zusammenfassung zusätzlich das ganze Kalender- bzw. Schuljahr.
  const horizon = { start: today, end: addDays(today, 366) };
  const absence = absenceRanges(today, yearOffset);
  const loadRange = {
    start: [horizon.start, absence.leave.start, absence.school.start].sort()[0],
    end: [horizon.end, absence.leave.end, absence.school.end].sort()[2],
  };
  const allEvents = await loadEvents(supabase, me, loadRange, persons);
  const events = allEvents.filter(
    (e) => e.end >= horizon.start && e.start <= horizon.end,
  );
  const conflicts = findConflicts(events, today);
  const titles = Object.fromEntries(events.map((e) => [e.id, e.title]));
  const summary = summarizeAbsences(allEvents, today, {
    includeLeave: me.isParent,
    personOrder: persons.map((p) => p.id),
    yearOffset,
  });

  // Nächste Termine: Termine und Reisen ohne Termin, ohne die „Nächste Reise“ oben.
  const unlinkedTrips = await loadUnlinkedTrips(
    supabase,
    me.householdId,
    horizon,
    events.map((e) => e.tripId),
  );
  const upcoming = [
    ...events.map((e) => ({
      key: `e-${e.id}`,
      href: `/jahr/termin/${e.id}`,
      title: e.title,
      start: e.start,
      end: e.end,
      tripId: e.tripId,
      isTrip: false,
    })),
    ...unlinkedTrips
      .filter((t) => t.status !== "done")
      .map((t) => ({
        key: `t-${t.id}`,
        href: `/reisen/${t.id}/plan`,
        title: t.title,
        start: t.start,
        end: t.end,
        tripId: t.id,
        isTrip: true,
      })),
  ]
    .filter((u) => !nextTrip || u.tripId !== nextTrip.id)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 5);

  const deadlines = events
    .flatMap((e) =>
      e.persons
        .filter(
          (p) =>
            p.schoolRequestDeadline &&
            p.schoolRequestDeadline >= today &&
            p.schoolStatus !== "requested" &&
            p.schoolStatus !== "approved",
        )
        .map((p) => ({
          eventId: e.id,
          title: e.title,
          name: p.name,
          deadline: p.schoolRequestDeadline as string,
        })),
    )
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, 5);

  const todoCount = checkins.length + polls.length;
  const hasRows =
    summary.school.rows.length > 0 || (summary.leave?.rows.length ?? 0) > 0;
  const showSummary = me.isParent || hasRows;
  const warningCount = deadlines.length + conflicts.length;

  return (
    <section className="space-y-6">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        Hallo {me.displayName}!
      </h1>

      {nextTrip && nextTrip.cover.src && (
        <CoverImage
          cover={{ ...nextTrip.cover, src: nextTrip.cover.src }}
          priority
        >
          <Link
            href={`/reisen/${nextTrip.id}/plan`}
            className="block p-5 pt-16 transition-opacity hover:opacity-95"
          >
            <NextTripText trip={nextTrip} today={today} />
          </Link>
        </CoverImage>
      )}
      {nextTrip && !nextTrip.cover.src && (
        <Link
          href={`/reisen/${nextTrip.id}/plan`}
          className="block rounded-2xl bg-(image:--hero) p-5 text-(--hero-foreground) shadow-card transition-opacity hover:opacity-95"
        >
          <NextTripText trip={nextTrip} today={today} />
        </Link>
      )}

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">
          Nächste Termine
        </h2>
        {upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Keine weiteren Termine in den nächsten 12 Monaten.
          </p>
        ) : (
          <Card className="divide-y px-4 py-1">
            {upcoming.map((u) => (
              <TodoRow
                key={u.key}
                href={u.href}
                icon={
                  u.isTrip ? (
                    <MapPin className="size-4" />
                  ) : (
                    <CalendarDays className="size-4" />
                  )
                }
                tone="primary"
                title={u.title}
                detail={formatDateRange(u.start, u.end)}
              />
            ))}
          </Card>
        )}
      </div>

      {todoCount > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">
            Zu erledigen
          </h2>
          <Card className="divide-y px-4 py-1">
            {checkins.map((c) => (
              <TodoRow
                key={`c-${c.id}`}
                href={`/reisen/${c.tripId}/plan`}
                icon={<Plane className="size-4" />}
                tone="flight"
                title={`Online-Check-in ${c.title}`}
                detail={`${c.tripTitle} · ${c.isOpen ? "Check-in ist offen" : checkinText(c)}`}
                badge={c.isOpen ? "Offen" : undefined}
              />
            ))}
            {polls.map((p) => (
              <TodoRow
                key={`p-${p.id}`}
                href={`/reisen/${p.tripId}/abstimmungen`}
                icon={<Vote className="size-4" />}
                tone="primary"
                title={p.question}
                detail={
                  p.tripTitle +
                  (p.expired && me.isParent
                    ? " · Abstimmung abgelaufen – entscheiden"
                    : p.votedByMe
                      ? " · abgestimmt"
                      : " · noch nicht abgestimmt")
                }
                badge={
                  !p.votedByMe || (p.expired && me.isParent)
                    ? "Offen"
                    : undefined
                }
              />
            ))}
          </Card>
        </div>
      )}

      {showSummary && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-muted-foreground">
              Urlaub und Schulbefreiung
            </h2>
            {me.isParent && (
              <div className="flex items-center gap-1">
                <Link
                  href={`/?jahr=${summaryYear - 1}`}
                  scroll={false}
                  aria-label="Vorheriges Jahr"
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
                >
                  <ChevronLeft className="size-4" aria-hidden />
                </Link>
                <span className="min-w-10 text-center text-sm font-semibold tabular-nums">
                  {summaryYear}
                </span>
                <Link
                  href={`/?jahr=${summaryYear + 1}`}
                  scroll={false}
                  aria-label="Nächstes Jahr"
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
                >
                  <ChevronRight className="size-4" aria-hidden />
                </Link>
              </div>
            )}
          </div>
          <Card className="space-y-4 p-4">
            {!hasRows && (
              <p className="text-sm text-muted-foreground">
                Keine Urlaubstage oder Schulbefreiungen in diesem Zeitraum.
              </p>
            )}
            {summary.leave && summary.leave.rows.length > 0 && (
              <AbsenceTable title="Urlaubstage" summary={summary.leave} />
            )}
            {summary.school.rows.length > 0 && (
              <AbsenceTable
                title="Schulbefreiung (Schultage)"
                summary={summary.school}
              />
            )}
          </Card>
        </div>
      )}

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">
          Noch zu beantragen und Konflikte
        </h2>
        {warningCount === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nichts offen, keine Konflikte.
          </p>
        ) : (
          <>
            {deadlines.length > 0 && (
              <Card className="divide-y px-4 py-1">
                {deadlines.map((d) => (
                  <TodoRow
                    key={`d-${d.eventId}-${d.name}`}
                    href={`/jahr/termin/${d.eventId}`}
                    icon={<School className="size-4" />}
                    tone="highlight"
                    title={`Schulbefreiung ${d.name}`}
                    detail={`${d.title} · Antrag bis ${formatDate(d.deadline)}`}
                  />
                ))}
              </Card>
            )}
            <ConflictList conflicts={conflicts} titles={titles} />
          </>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        Zum{" "}
        <Link href="/jahr" className="font-medium text-primary underline">
          Jahresplaner
        </Link>
        .
      </p>
    </section>
  );
}

const days = (n: number) => n.toLocaleString("de-DE");

function AbsenceTable({
  title,
  summary,
}: {
  title: string;
  summary: AbsenceSummary;
}) {
  const showRejected = summary.total.rejected > 0;
  const rows = [
    ...summary.rows.map((r) => ({ ...r, key: r.personId, bold: false })),
    ...(summary.rows.length > 1
      ? [{ ...summary.total, key: "total", name: "Gesamt", bold: true }]
      : []),
  ];
  return (
    <div>
      <p className="mb-1.5 text-sm font-semibold">
        {title}{" "}
        <span className="font-normal text-muted-foreground">
          · {summary.label}
        </span>
      </p>
      <table className="w-full text-sm tabular-nums">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 text-left font-normal">Person</th>
            <th className="py-1 text-right font-normal">benötigt</th>
            <th className="py-1 text-right font-normal">genehmigt</th>
            <th className="py-1 text-right font-normal">beantragt</th>
            {showRejected && (
              <th className="py-1 text-right font-normal">abgelehnt</th>
            )}
            <th className="py-1 text-right font-normal">offen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className={r.bold ? "border-t font-semibold" : undefined}
            >
              <td className="py-1">{r.name}</td>
              <td className="py-1 text-right">{days(r.needed)}</td>
              <td className="py-1 text-right">{days(r.approved)}</td>
              <td className="py-1 text-right">{days(r.requested)}</td>
              {showRejected && (
                <td className="py-1 text-right">{days(r.rejected)}</td>
              )}
              <td
                className={
                  r.open > 0
                    ? "py-1 text-right font-semibold text-highlight"
                    : "py-1 text-right"
                }
              >
                {days(r.open)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TONES = {
  flight: "bg-(--kind-flight-soft) text-(--kind-flight)",
  primary: "bg-accent text-primary",
  highlight: "bg-highlight-soft text-highlight",
} as const;

function TodoRow({
  href,
  icon,
  tone,
  title,
  detail,
  badge,
}: {
  href: string;
  icon: React.ReactNode;
  tone: keyof typeof TONES;
  title: string;
  detail: string;
  badge?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={`${title}: ${detail}`}
      className="flex min-h-14 items-center gap-3 py-2.5"
    >
      <span
        aria-hidden
        className={`flex size-8 shrink-0 items-center justify-center rounded-[10px] ${TONES[tone]}`}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
      {badge && (
        <span className="shrink-0 rounded-full bg-highlight px-2.5 py-0.5 text-xs font-semibold text-highlight-foreground">
          {badge}
        </span>
      )}
    </Link>
  );
}

function Countdown({
  start,
  end,
  today,
}: {
  start: string;
  end: string;
  today: string;
}) {
  if (today < start) {
    const n = daysBetween(today, start);
    return (
      <p className="mt-3 flex items-baseline gap-2">
        <span className="text-4xl leading-none font-extrabold text-(--hero-number) tabular-nums">
          {n}
        </span>
        <span className="text-sm">
          {n === 1 ? "Tag bis zur Abfahrt" : "Tage bis zur Abfahrt"}
        </span>
      </p>
    );
  }
  return (
    <p className="mt-3 flex items-baseline gap-2">
      <span className="text-sm">Heute Tag</span>
      <span className="text-4xl leading-none font-extrabold text-(--hero-number) tabular-nums">
        {daysBetween(start, today) + 1}
      </span>
      <span className="text-sm">von {daysBetween(start, end) + 1}</span>
    </p>
  );
}

function NextTripText({ trip, today }: { trip: TripSummary; today: string }) {
  return (
    <>
      <p className="text-sm opacity-85">Nächste Reise</p>
      <p className="mt-0.5 text-xl leading-snug font-bold tracking-tight">
        {trip.title}
      </p>
      <p className="mt-1 text-sm opacity-90">
        {formatDateRange(trip.start_date, trip.end_date)}
      </p>
      <Countdown start={trip.start_date} end={trip.end_date} today={today} />
    </>
  );
}
