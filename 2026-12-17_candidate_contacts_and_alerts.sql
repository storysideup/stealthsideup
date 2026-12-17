-- StealthSideUp: separate mobile and email contacts, plus the candidate's alert preference.
-- Safe to run more than once. Run this in the Supabase SQL editor BEFORE deploying the new code.

alter table candidates add column if not exists phone text;
alter table candidates add column if not exists email text;
alter table candidates add column if not exists alert_preference text;

-- Backfill existing candidates from the old single "contact" column.
update candidates
   set phone = right(regexp_replace(contact, '\D', '', 'g'), 10)
 where contact_type = 'phone' and phone is null and contact is not null;

update candidates
   set email = lower(trim(contact))
 where contact_type = 'email' and email is null and contact is not null;

-- Existing phone candidates keep getting WhatsApp alerts; existing email candidates get email alerts.
update candidates
   set alert_preference = case when contact_type = 'email' then 'email' else 'whatsapp' end
 where alert_preference is null;

create index if not exists candidates_phone_idx on candidates (phone);
create index if not exists candidates_email_idx on candidates (email);
