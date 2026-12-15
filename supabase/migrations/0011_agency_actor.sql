set search_path = tca, extensions, public;
-- Timeline entries made by agency people say so, so a done-for-you client sees "your agency" did it.
alter table activities drop constraint if exists activities_actor_check;
alter table activities add constraint activities_actor_check check (actor in ('user', 'agency', 'automation', 'system'));
