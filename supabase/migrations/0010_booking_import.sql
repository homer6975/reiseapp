-- Buchungsimport per E-Mail und PDF (RP-07, Entscheidung Markus 09.12.2026).
-- Mails kommen per IMAP aus einem eigenen Postfach oder als Upload (.eml/.pdf).
-- Claude erkennt Einträge; nichts wird automatisch eingetragen, Eltern bestätigen.
-- Nur Eltern sehen und bearbeiten den Eingang (Buchungsmails enthalten Preise).

alter table inbound_email
  add column message_id text,
  add column source     text not null default 'imap' check (source in ('imap', 'upload')),
  add column label      text,
  add column created_by uuid references person(id) on delete set null,
  add column parsed_at  timestamptz;

-- Doppelte Abrufe derselben Mail verhindern.
create unique index inbound_email_message_idx
  on inbound_email (household_id, message_id) where message_id is not null;
create index inbound_email_list_idx
  on inbound_email (household_id, status, received_at desc);

-- Anhänge (PDF) bis zur Übernahme nach kDrive. Danach wird content_b64 geleert.
create table inbound_attachment (
  id               uuid primary key default gen_random_uuid(),
  inbound_email_id uuid not null references inbound_email(id) on delete cascade,
  household_id     uuid not null references household(id) on delete cascade,
  filename         text not null,
  mime_type        text not null,
  size_bytes       int not null,
  content_b64      text,
  document_link_id uuid references document_link(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index inbound_attachment_email_idx on inbound_attachment (inbound_email_id);

alter table inbound_attachment enable row level security;

create policy inbound_parent_write on inbound_email
  for all using (is_parent(household_id)) with check (is_parent(household_id));
create policy inbound_attachment_parent on inbound_attachment
  for all using (is_parent(household_id)) with check (is_parent(household_id));
