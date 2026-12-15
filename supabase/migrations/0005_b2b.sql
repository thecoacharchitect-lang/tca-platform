set search_path = tca, extensions, public;
-- Sprint 8–9: B2B (Demo Exports) support.
-- Stage checklists: entering a stage can create tasks (meeting prep, export documents).
alter table funnel_stages add column if not exists checklist jsonb not null default '[]'::jsonb;
do $$ begin
  alter table funnel_stages add constraint funnel_stages_checklist_list check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 15);
exception when duplicate_object then null; end $$;

-- A task made by the platform carries where it came from, so a retry never doubles it.
alter table tasks add column if not exists origin text;
create unique index if not exists tasks_origin on tasks (workspace_id, origin) where origin is not null;
create index if not exists tasks_related on tasks (workspace_id, related_type, related_id);

-- Orders belong to the buying company too (B2B).
alter table orders add column if not exists company_id uuid references companies (id) on delete set null;
create index if not exists orders_company on orders (workspace_id, company_id);

-- Finding a company again by name or website.
alter table companies add column if not exists domain text
  generated always as (nullif(lower(regexp_replace(coalesce(website, ''), '^(https?://)?(www\.)?([^/?#]+).*$', '\3')), '')) stored;
create index if not exists companies_name on companies (workspace_id, lower(name));
create index if not exists companies_domain on companies (workspace_id, domain);
create index if not exists contacts_company on contacts (workspace_id, company_id);
