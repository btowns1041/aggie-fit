-- S-09: an `admin` role above `staff`.
--
-- In its own migration because Postgres can't use a new enum value in the
-- same transaction that adds it; 20261211020000_access_hardening.sql uses it.

alter type public.member_role add value if not exists 'admin';
