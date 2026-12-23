-- Historical posts have no reliable channel. Drafts record it only on publication.
-- Text rather than an enum lets future posting entry points add channels without DDL.
alter table memes add column posted_via text
  check (posted_via is null or (posted_at is not null and posted_via ~ '^[a-z][a-z0-9_-]*$'));
