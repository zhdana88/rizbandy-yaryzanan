update public.weekly_availability_signups
set response = 'not_coming'
where response = 'maybe';

alter table public.weekly_availability_signups
  drop constraint if exists weekly_availability_signups_response_check;

alter table public.weekly_availability_signups
  add constraint weekly_availability_signups_response_check
  check (response in ('coming', 'not_coming'));
