-- Local development seed. Runs after migrations on `supabase db reset`.
-- Everything here is fake: Banner IDs start with 000, emails are made up,
-- and the shared password exists only in local databases. Never run this
-- against a hosted project.
--
-- Accounts (password for all: aggiefit-local-1):
--   student1@aggies.ncat.edu   student, active      Banner 000000001
--   student2@aggies.ncat.edu   student, active      Banner 000000002
--   suspended@aggies.ncat.edu  student, suspended   Banner 000000003
--   staff1@ncat.edu            staff                Banner 000000010
--   admin1@ncat.edu            admin                Banner 000000020
--   kiosk1@ncat.edu            kiosk                Banner 000000030
--   unclaimed@aggies.ncat.edu  student, no account yet (sign up, then claim_member())

-- ── Auth users ───────────────────────────────────────────────────────────
with seed_users (id, email) as (
  values
    ('00000000-0000-4000-a000-000000000001'::uuid, 'student1@aggies.ncat.edu'),
    ('00000000-0000-4000-a000-000000000002'::uuid, 'student2@aggies.ncat.edu'),
    ('00000000-0000-4000-a000-000000000003'::uuid, 'suspended@aggies.ncat.edu'),
    ('00000000-0000-4000-a000-000000000010'::uuid, 'staff1@ncat.edu'),
    ('00000000-0000-4000-a000-000000000020'::uuid, 'admin1@ncat.edu'),
    ('00000000-0000-4000-a000-000000000030'::uuid, 'kiosk1@ncat.edu')
),
new_users as (
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  )
  select
    '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
    extensions.crypt('aggiefit-local-1', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(),
    '', '', '', ''
  from seed_users
  returning id, email
)
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(), id, id::text, 'email',
  jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true),
  now(), now(), now()
from new_users;

-- ── Members ──────────────────────────────────────────────────────────────
insert into public.members (id, auth_user_id, banner_id, card_barcode, first_name, last_name, email, role, status) values
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-000000000001', '000000001', 'TEST0001', 'Ava', 'Student', 'student1@aggies.ncat.edu', 'student', 'active'),
  ('00000000-0000-4000-b000-000000000002', '00000000-0000-4000-a000-000000000002', '000000002', 'TEST0002', 'Ben', 'Student', 'student2@aggies.ncat.edu', 'student', 'active'),
  ('00000000-0000-4000-b000-000000000003', '00000000-0000-4000-a000-000000000003', '000000003', 'TEST0003', 'Cal', 'Suspended', 'suspended@aggies.ncat.edu', 'student', 'suspended'),
  ('00000000-0000-4000-b000-000000000010', '00000000-0000-4000-a000-000000000010', '000000010', 'TEST0010', 'Dee', 'Staff', 'staff1@ncat.edu', 'staff', 'active'),
  ('00000000-0000-4000-b000-000000000020', '00000000-0000-4000-a000-000000000020', '000000020', 'TEST0020', 'Eve', 'Admin', 'admin1@ncat.edu', 'admin', 'active'),
  ('00000000-0000-4000-b000-000000000030', '00000000-0000-4000-a000-000000000030', '000000030', null, 'Front', 'Kiosk', 'kiosk1@ncat.edu', 'kiosk', 'active'),
  ('00000000-0000-4000-b000-000000000040', null, '000000040', 'TEST0040', 'Fay', 'Unclaimed', 'unclaimed@aggies.ncat.edu', 'student', 'active');

-- ── Reference data ───────────────────────────────────────────────────────
insert into public.classes (id, name, description, category, default_capacity) values
  ('00000000-0000-4000-c000-000000000001', 'Sunrise Yoga', 'Gentle flow to start the day.', 'mind-body', 20),
  ('00000000-0000-4000-c000-000000000002', 'Aggie HIIT', 'Thirty minutes, all out.', 'cardio', 16),
  ('00000000-0000-4000-c000-000000000003', 'Spin', 'Indoor cycling.', 'cardio', 12);

-- A week of classes starting tomorrow (campus time).
insert into public.class_sessions (class_id, instructor, room, starts_at, ends_at, capacity)
select
  c.id,
  c.instructor,
  c.room,
  ((date_trunc('day', now() at time zone 'America/New_York') + make_interval(days => d, hours => c.start_hour)) at time zone 'America/New_York'),
  ((date_trunc('day', now() at time zone 'America/New_York') + make_interval(days => d, hours => c.start_hour, mins => 50)) at time zone 'America/New_York'),
  c.capacity
from generate_series(1, 7) as d,
  (values
    ('00000000-0000-4000-c000-000000000001'::uuid, 'Coach Rivers', 'Studio A', 7, 20),
    ('00000000-0000-4000-c000-000000000002'::uuid, 'Coach Banks', 'Studio B', 12, 16),
    ('00000000-0000-4000-c000-000000000003'::uuid, 'Coach Lee', 'Spin Room', 17, 12)
  ) as c (id, instructor, room, start_hour, capacity);

insert into public.exercises (name, muscle_group) values
  ('Back squat', 'legs'), ('Bench press', 'chest'), ('Deadlift', 'back'),
  ('Overhead press', 'shoulders'), ('Pull-up', 'back'), ('Plank', 'core');

insert into public.achievements (code, title, description) values
  ('first_visit', 'First visit', 'Checked in for the first time.'),
  ('ten_visits', 'Regular', 'Ten visits to the rec center.'),
  ('first_class', 'Class act', 'Attended your first class.');

insert into public.announcements (title, body, created_by) values
  ('Welcome to Aggie Fit', 'Scan your Aggie OneCard at the front desk to check in.', '00000000-0000-4000-b000-000000000010');

-- A few past visits so the busy-times chart has something to show.
insert into public.check_ins (member_id, checked_in_at, checked_out_at, method)
select
  m.id,
  ((date_trunc('day', now() at time zone 'America/New_York') - make_interval(days => d, hours => -(10 + (d % 8)))) at time zone 'America/New_York'),
  ((date_trunc('day', now() at time zone 'America/New_York') - make_interval(days => d, hours => -(11 + (d % 8)))) at time zone 'America/New_York'),
  'card'
from generate_series(1, 27) as d,
  (values ('00000000-0000-4000-b000-000000000001'::uuid), ('00000000-0000-4000-b000-000000000002'::uuid)) as m (id);
