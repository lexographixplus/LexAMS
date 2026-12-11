-- Deleting a participant sets certificates.participant_id to null. Certificates
-- issued through the normal workflow hold no recipient name of their own, so the
-- delete violated certificates_recipient_check and failed. Copy the name and
-- email onto the certificate first so issued certificates stay verifiable.
create or replace function snapshot_certificate_recipient() returns trigger
language plpgsql as $$
begin
  update certificates
  set recipient_name = coalesce(nullif(btrim(recipient_name), ''), nullif(btrim(old.name), ''), 'Former participant'),
      recipient_email = coalesce(nullif(btrim(recipient_email), ''), old.email)
  where participant_id = old.id;
  return old;
end;
$$;

drop trigger if exists participants_snapshot_certificate_recipient on participants;
create trigger participants_snapshot_certificate_recipient
  before delete on participants
  for each row execute function snapshot_certificate_recipient();
