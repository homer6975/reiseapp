-- Planen ohne Mitreisen: Eltern können eine Reise mitplanen, ohne selbst dabei zu sein
-- (z. B. Reise nur der Kinder). Bisher hieß jede trip_member-Zeile „reist mit“.
-- travels = false nur zusammen mit role = 'planner'. Packliste, Jahresplaner, Termin
-- und PDF zählen nur Zeilen mit travels = true.
-- Keine Kosten, daher gelten die bestehenden trip_member-Regeln (alle lesen, Eltern schreiben).

alter table trip_member
  add column travels boolean not null default true,
  add constraint trip_member_travels_or_plans check (travels or role = 'planner');
