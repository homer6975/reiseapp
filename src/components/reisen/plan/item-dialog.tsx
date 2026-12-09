"use client";

import { useState, type ReactNode } from "react";

import { ArrowLeftRight, House } from "lucide-react";

import { ActionForm } from "@/components/forms/action-form";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ItemPrefill } from "@/lib/booking-import";
import type { FormState } from "@/lib/form-state";
import { formatDayShort } from "@/lib/format";
import { MULTI_DAY_KINDS, type ItemKind } from "@/lib/schemas/day-item";
import {
  airportTimeZone,
  DEFAULT_TZ,
  localDate,
  localTime,
} from "@/lib/timezone";
import { ITEM_KINDS, TRANSPORT_MODES } from "@/lib/trip-labels";
import { deleteDayItem, saveDayItem } from "@/server/actions/day-items";
import type { PlanItem } from "@/server/trips/data";

import { DrivePlanner, type AppliedDrive } from "./drive-planner";
import { PlaceInput } from "./place-input";

export type EditTarget = {
  item?: PlanItem;
  day: string | null;
  /** Vorbelegung eines neuen Eintrags (z. B. aus dem Buchungsimport). */
  prefill?: ItemPrefill;
  /** Abweichende Speicher-Aktion samt Zusatzfeldern (Buchungsimport). */
  save?: {
    action: (prev: FormState, formData: FormData) => Promise<FormState>;
    hidden: Record<string, string>;
    submitLabel: string;
  };
} | null;

type Geo = NonNullable<PlanItem["place"]>;
type NamedPlace = { name: string; geo: Geo | null };
/** Heimatadresse des Haushalts, Standard-Start einer neuen Fahrt. */
export type HomePlace = { name: string; geo: Geo } | null;

const ZONES =
  typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : [DEFAULT_TZ];

export function ItemDialog({
  tripId,
  days,
  target,
  home,
  onClose,
}: {
  tripId: string;
  days: string[];
  target: EditTarget;
  home: HomePlace;
  onClose: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {target && (
        <DialogContent
          title={target.item ? "Eintrag bearbeiten" : "Neuer Eintrag"}
        >
          <ItemForm
            key={
              target.item?.id ??
              `new-${target.day}-${JSON.stringify(target.save?.hidden ?? {})}`
            }
            tripId={tripId}
            days={days}
            target={target}
            home={home}
            onDone={onClose}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

function ItemForm({
  tripId,
  days,
  target,
  home,
  onDone,
}: {
  tripId: string;
  days: string[];
  target: NonNullable<EditTarget>;
  home: HomePlace;
  onDone: () => void;
}) {
  const item = target.item;
  // Vorbelegung: bestehender Eintrag oder Vorschlag; `item` allein steht für „bearbeiten“.
  const init: (ItemPrefill & Partial<PlanItem>) | undefined =
    item ?? target.prefill;
  const d = init?.details ?? {};
  const s = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
  const [kind, setKind] = useState<ItemKind>(init?.kind ?? "activity");
  const startTz = init?.tz ?? DEFAULT_TZ;
  const endTzInitial = init?.end_tz ?? startTz;
  const [tz, setTz] = useState(startTz);
  const [endTz, setEndTz] = useState(endTzInitial);
  const multiDay = MULTI_DAY_KINDS.includes(kind);
  const travel = kind === "flight" || kind === "transport";

  const [day, setDay] = useState(init ? (init.day ?? "") : (target.day ?? ""));
  const [startTime, setStartTime] = useState(
    init?.start_at ? localTime(init.start_at, startTz) : "",
  );
  const [endDate, setEndDate] = useState(
    init?.end_at ? localDate(init.end_at, endTzInitial) : "",
  );
  const [endTime, setEndTime] = useState(
    init?.end_at ? localTime(init.end_at, endTzInitial) : "",
  );
  const [mode, setMode] = useState(s("mode") || "car");
  const driving = kind === "transport" && (mode === "car" || mode === "rental");

  // Fahrt: Start (place) und Ziel (end_place). Neue Fahrten starten zu Hause.
  const [from, setFrom] = useState<NamedPlace>(
    init?.placeName || item
      ? { name: init?.placeName ?? "", geo: init?.place ?? null }
      : { name: home?.name ?? "", geo: home?.geo ?? null },
  );
  const [to, setTo] = useState<NamedPlace>({
    name: init?.endPlaceName ?? "",
    geo: init?.endPlace ?? null,
  });
  // Erhöhen erzwingt neue Vorbelegung der Ortsfelder (Tauschen, „Zuhause“).
  const [placeKey, setPlaceKey] = useState(0);
  const [drive, setDrive] = useState({
    vehicle: s("vehicle"),
    distanceKm: typeof d.distanceKm === "number" ? String(d.distanceKm) : "",
    driveMin: typeof d.driveMin === "number" ? String(d.driveMin) : "",
  });

  function applyDrive({ plan, departureDate, departureTime }: AppliedDrive) {
    const arrival = endDate || day;
    setStartTime(departureTime);
    if (departureDate !== day && days.includes(departureDate)) {
      setDay(departureDate);
    }
    setEndDate(arrival);
    setDrive({
      vehicle: plan.vehicleName,
      distanceKm: String(plan.distanceKm),
      driveMin: String(plan.driveMin),
    });
  }

  const text = (name: string, label: string, props = {}) => (
    <Field label={label} htmlFor={`f-${name}`}>
      <Input
        id={`f-${name}`}
        name={`d_${name}`}
        defaultValue={s(name)}
        {...props}
      />
    </Field>
  );
  const check = (name: string, label: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        name={`d_${name}`}
        defaultChecked={d[name] === true}
        className="size-5"
      />
      {label}
    </label>
  );

  let specific: ReactNode = null;
  switch (kind) {
    case "flight":
      specific = (
        <>
          {text("airline", "Airline")}
          {text("flightNo", "Flugnummer")}
          <Field label="Von (Flughafen)" htmlFor="f-fromIata">
            <Input
              id="f-fromIata"
              name="d_fromIata"
              defaultValue={s("fromIata")}
              maxLength={3}
              placeholder="FRA"
              onChange={(e) => {
                const z = airportTimeZone(e.target.value);
                if (z) setTz(z);
              }}
            />
          </Field>
          <Field label="Nach (Flughafen)" htmlFor="f-toIata">
            <Input
              id="f-toIata"
              name="d_toIata"
              defaultValue={s("toIata")}
              maxLength={3}
              placeholder="JFK"
              onChange={(e) => {
                const z = airportTimeZone(e.target.value);
                if (z) setEndTz(z);
              }}
            />
          </Field>
          {text("terminalDep", "Terminal Abflug")}
          {text("terminalArr", "Terminal Ankunft")}
          <Field label="Sitze" htmlFor="f-seats">
            <Input
              id="f-seats"
              name="d_seats"
              defaultValue={Array.isArray(d.seats) ? d.seats.join(", ") : ""}
              placeholder="32A, 32B"
            />
          </Field>
          {text("baggage", "Gepäck")}
          <Field
            label="Online-Check-in ab (Ortszeit Abflug)"
            htmlFor="f-checkin"
          >
            <Input
              id="f-checkin"
              name="checkin_local"
              type="datetime-local"
              defaultValue={
                typeof d.checkinOpensAt === "string"
                  ? `${localDate(d.checkinOpensAt, startTz)}T${localTime(d.checkinOpensAt, startTz)}`
                  : ""
              }
            />
          </Field>
        </>
      );
      break;
    case "transport":
      specific = (
        <>
          <Field label="Verkehrsmittel" htmlFor="f-mode">
            <NativeSelect
              id="f-mode"
              name="d_mode"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              {Object.entries(TRANSPORT_MODES).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {text("provider", "Anbieter")}
          {(mode !== "car" || s("pickup") || s("dropoff")) && (
            <>
              {text("pickup", "Abholung/Abfahrt")}
              {text("dropoff", "Rückgabe/Ankunft")}
            </>
          )}
          <Field label="Start" htmlFor="f-place">
            <PlaceInput
              key={`from-${placeKey}`}
              id="f-place"
              defaultName={from.name}
              defaultGeo={from.geo}
              onChange={(name, geo) => setFrom({ name, geo })}
            />
          </Field>
          <Field label="Ziel" htmlFor="f-end-place">
            <PlaceInput
              key={`to-${placeKey}`}
              id="f-end-place"
              prefix="end_place"
              defaultName={to.name}
              defaultGeo={to.geo}
              onChange={(name, geo) => setTo({ name, geo })}
            />
          </Field>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setFrom(to);
                setTo(from);
                setPlaceKey((k) => k + 1);
              }}
            >
              <ArrowLeftRight aria-hidden /> Start und Ziel tauschen
            </Button>
            {home && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setTo({ name: home.name, geo: home.geo });
                  setPlaceKey((k) => k + 1);
                }}
              >
                <House aria-hidden /> Nach Hause
              </Button>
            )}
          </div>
          {driving && (
            <>
              <DrivePlanner
                from={from.geo}
                to={to.geo}
                arrivalDate={endDate || day || null}
                arrivalTime={endTime}
                tz={tz}
                endTz={endTz}
                selected={drive.vehicle || null}
                onApply={applyDrive}
              />
              <input type="hidden" name="d_vehicle" value={drive.vehicle} />
              <input
                type="hidden"
                name="d_distanceKm"
                value={drive.distanceKm}
              />
              <input type="hidden" name="d_driveMin" value={drive.driveMin} />
            </>
          )}
        </>
      );
      break;
    case "lodging":
    case "campsite":
      specific = (
        <>
          <Field label="Nächte" htmlFor="f-nights">
            <Input
              id="f-nights"
              name="nights"
              type="number"
              min={1}
              max={60}
              defaultValue={init ? Math.max(1, init.span_days - 1) : 1}
            />
          </Field>
          {text("checkIn", "Check-in", { type: "time" })}
          {text("checkOut", "Check-out", { type: "time" })}
          {kind === "campsite" && text("pitch", "Stellplatz")}
          {text("phone", "Telefon", { type: "tel" })}
          {kind === "lodging" && check("breakfast", "Frühstück")}
        </>
      );
      break;
    case "game":
      specific = (
        <>
          {text("team", "Team", { placeholder: "12U" })}
          {text("opponent", "Gegner")}
          {text("field", "Platz")}
          {text("uniform", "Trikot")}
          <Field label="Ankunft vorher (Min.)" htmlFor="f-arrivalBefore">
            <Input
              id="f-arrivalBefore"
              name="d_arrivalBefore"
              type="number"
              min={0}
              max={600}
              defaultValue={
                typeof d.arrivalBefore === "number" ? d.arrivalBefore : ""
              }
            />
          </Field>
        </>
      );
      break;
    default:
      specific = (
        <Field label="Text" htmlFor="f-text" className="sm:col-span-2">
          <textarea
            id="f-text"
            name="d_text"
            rows={3}
            defaultValue={s("text")}
            className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
        </Field>
      );
  }

  return (
    <div className="space-y-4">
      <ActionForm
        action={target.save?.action ?? saveDayItem}
        submitLabel={
          target.save?.submitLabel ?? (item ? "Speichern" : "Eintragen")
        }
        aria-label={item ? "Eintrag bearbeiten" : "Neuer Eintrag"}
        onSuccess={onDone}
      >
        <input type="hidden" name="trip_id" value={tripId} />
        {item && <input type="hidden" name="id" value={item.id} />}
        {Object.entries(target.save?.hidden ?? {}).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <datalist id="tz-list">
          {ZONES.map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Art" htmlFor="f-kind">
            <NativeSelect
              id="f-kind"
              name="kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as ItemKind)}
            >
              {Object.entries(ITEM_KINDS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Tag" htmlFor="f-day">
            <NativeSelect
              id="f-day"
              name="day"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            >
              <option value="">Ideen-Ablage</option>
              {days.map((day) => (
                <option key={day} value={day}>
                  {formatDayShort(day)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Titel" htmlFor="f-title" className="sm:col-span-2">
            <Input
              id="f-title"
              name="title"
              defaultValue={init?.title}
              required
            />
          </Field>
          {!multiDay && (
            <Field
              label={travel ? "Abfahrt/Abflug" : "Beginn"}
              htmlFor="f-start"
            >
              <Input
                id="f-start"
                name="start_time"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </Field>
          )}
          <Field label={travel ? "Zeitzone Abflug" : "Zeitzone"} htmlFor="f-tz">
            <Input
              id="f-tz"
              name="tz"
              list="tz-list"
              value={tz}
              onChange={(e) => setTz(e.target.value)}
            />
          </Field>
          {travel && (
            <Field label="Ankunftstag" htmlFor="f-end-date">
              <Input
                id="f-end-date"
                name="end_date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </Field>
          )}
          {!multiDay && (
            <Field label={travel ? "Ankunft" : "Ende"} htmlFor="f-end">
              <Input
                id="f-end"
                name="end_time"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </Field>
          )}
          {travel && (
            <Field label="Zeitzone Ankunft" htmlFor="f-end-tz">
              <Input
                id="f-end-tz"
                name="end_tz"
                list="tz-list"
                value={endTz}
                onChange={(e) => setEndTz(e.target.value)}
              />
            </Field>
          )}
          {specific}
          {kind !== "transport" && (
            <Field label="Ort" htmlFor="f-place">
              <PlaceInput
                id="f-place"
                defaultName={init?.placeName ?? ""}
                defaultGeo={init?.place ?? null}
              />
            </Field>
          )}
          <Field label="Buchungsnummer" htmlFor="f-booking">
            <Input
              id="f-booking"
              name="booking_ref"
              defaultValue={init?.booking_ref ?? ""}
            />
          </Field>
          <Field label="Link" htmlFor="f-url" className="sm:col-span-2">
            <Input
              id="f-url"
              name="url"
              type="url"
              defaultValue={init?.url ?? ""}
            />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          Uhrzeiten in Ortszeit der jeweiligen Zeitzone.
        </p>
      </ActionForm>
      {item && (
        <ActionForm
          action={deleteDayItem}
          submitLabel="Eintrag löschen"
          submitVariant="outline"
          confirm="Eintrag löschen?"
          aria-label="Eintrag löschen"
          onSuccess={onDone}
        >
          <input type="hidden" name="trip_id" value={tripId} />
          <input type="hidden" name="id" value={item.id} />
        </ActionForm>
      )}
    </div>
  );
}
